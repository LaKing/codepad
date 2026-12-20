// @DOC Prepare and verify release images and their receipts without starting an application (deploy-release.sh, quick-deploy.sh, rollback-release.sh).
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import * as receipts from "./release-receipt.mjs";
import { quickAdopt, quickVerdict } from "./release-quick.mjs";
import { describeWorktree, git, receiptOf, refusePrivate, releaseSelection, worktreeEntries } from "./release-worktree.mjs";

const { safePath, readJson } = receipts;

function claim(destination, parts) {
    const file = path.join(destination, ...parts);
    if (fs.existsSync(file)) throw new Error("Overlapping release ownership: " + parts.join("/"));
    return file;
}

function write(file, data, executable) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
    fs.chmodSync(file, executable ? 0o755 : 0o644);
}

// Git content, never the mutable working tree, supplies every byte.
export function exportCommitted(repo, revision, scope, destination) {
    if (git(repo, "status", "--porcelain", "--untracked-files=all", "--", ...scope).length) throw new Error("Uncommitted files in release scope: " + repo);
    const blobs = [];
    for (const entry of git(repo, "ls-tree", "-rz", revision, "--", ...scope).toString("utf8").split("\0").filter(Boolean)) {
        const tab = entry.indexOf("\t");
        const [mode, kind, oid] = entry.slice(0, tab).split(" ");
        const name = entry.slice(tab + 1);
        if (kind !== "blob" || (mode !== "100644" && mode !== "100755")) throw new Error("Unsupported committed entry: " + name);
        const parts = safePath(name);
        refusePrivate(parts, "Private/generated content in committed release scope: ");
        blobs.push({ oid, file: claim(destination, parts), executable: mode === "100755" });
    }
    if (blobs.length === 0) return;
    // One cat-file --batch call answers every object in order: "<oid> blob <size>\n<bytes>\n".
    const output = execFileSync("git", ["-C", String(repo), "cat-file", "--batch"], { input: blobs.map((blob) => blob.oid + "\n").join(""), maxBuffer: Infinity });
    let offset = 0;
    for (const blob of blobs) {
        const end = output.indexOf(10, offset);
        const header = output.subarray(offset, end).toString().split(" ");
        const size = Number(header[2]);
        if (end < 0 || header[1] !== "blob" || !Number.isInteger(size) || output[end + 1 + size] !== 10) throw new Error("Invalid Git object response");
        write(blob.file, output.subarray(end + 1, end + 1 + size), blob.executable);
        offset = end + size + 2;
    }
}

// The working tree's release selection (release-worktree.mjs worktreeEntries), written out.
export function exportWorktree(repo, scope, destination, preserved = []) {
    const entries = [];
    for (const { parts, source, executable } of worktreeEntries(repo, scope, preserved)) {
        const data = fs.readFileSync(source);
        write(claim(destination, parts), data, executable);
        entries.push([parts.join("/"), { sha256: createHash("sha256").update(data).digest("hex"), mode: executable ? 0o755 : 0o644 }]);
    }
    return entries;
}

export function prepare({ framework, application, output, worktree = false }) {
    if (fs.existsSync(output)) throw new Error("Candidate already exists: " + output);
    const selection = releaseSelection({ framework, application, worktree });
    const { roots, files, carried, preserved, frameworkPathspecs, applicationPathspecs } = selection;
    fs.mkdirSync(path.dirname(output), { recursive: true });
    const scratch = fs.mkdtempSync(path.join(path.dirname(output), "release-"));
    try {
        const image = path.join(scratch, "image");
        fs.mkdirSync(image);
        let inventory;
        if (worktree) {
            inventory = Object.fromEntries([
                ...exportWorktree(framework, frameworkPathspecs, image, preserved),
                ...exportWorktree(application, applicationPathspecs, image, preserved),
            ]);
        } else {
            exportCommitted(framework, selection.frameworkRevision, frameworkPathspecs, image);
            exportCommitted(application, selection.applicationRevision, applicationPathspecs, image);
        }
        for (const name of roots) if (!fs.statSync(path.join(image, name), { throwIfNoEntry: false })?.isDirectory()) throw new Error("Missing collection: " + name);
        for (const name of [...files, ...carried]) if (!fs.statSync(path.join(image, name), { throwIfNoEntry: false })?.isFile()) throw new Error("Missing root file: " + name);
        fs.writeFileSync(path.join(scratch, "receipt.json"), receipts.serializeReceipt(receiptOf(selection, inventory ?? receipts.inventory(image))));
        receipts.verify(scratch);
        fs.chmodSync(scratch, 0o755);
        fs.renameSync(scratch, output);
    } finally {
        fs.rmSync(scratch, { recursive: true, force: true });
    }
    return output;
}

// Readers the deploy scripts use instead of inline interpreters; each prints what the script consumes. A JSON value
// the inline Python could not read (a missing list, a list of non-strings, a non-object) fails here as it failed there.
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
function required(value, field) {
    if (value === undefined) throw new Error("Missing " + field);
    return receipts.stringList(value, field);
}
function fileMap(receipt) {
    if (!isObject(receipt?.files)) throw new Error("Invalid receipt: files is not a map");
    return receipt.files;
}

// print() of a JSON scalar as Python showed it: the preflight caller runs that text as a path, so null must stay
// "None" (a missing script, which refuses the deploy) instead of becoming "" (no check at all).
function pythonText(value) {
    if (typeof value === "string") return value;
    if (value === null) return "None";
    if (typeof value === "boolean") return value ? "True" : "False";
    if (Number.isInteger(value)) return String(value);
    // A list, map or fraction never named a script: Python ran a path that cannot exist, so refuse here too.
    throw new Error("Unsupported preDeployCheck value: " + JSON.stringify(value));
}

const readers = {
    summary: ([file]) => {
        const r = readJson(file);
        const u = r.uncommitted === undefined ? {} : r.uncommitted;
        if (!isObject(u)) throw new Error("Invalid receipt: uncommitted is not a map");
        const count = (value) => {
            if (value === undefined) return 0;
            if (typeof value === "number" || typeof value === "boolean") return Math.trunc(Number(value));
            throw new Error("Invalid receipt: uncommitted count is not a number");
        };
        return [`Snapshot: framework ${r.frameworkRevision.slice(0, 9)} + ${count(u.framework)} uncommitted, application ${r.applicationRevision.slice(0, 9)} + ${count(u.application)} uncommitted, ${Object.keys(fileMap(r)).length} files`];
    },
    roots: ([file]) => {
        const r = readJson(file);
        return [[...required(r.collections, "collections"), ...required(r.rootFiles, "rootFiles")].join("\n")];
    },
    excludes: ([file, name]) => receipts.stringList(readJson(file).preservedCollectionPaths, "preservedCollectionPaths").filter((kept) => kept.startsWith(name + "/")).map((kept) => "--exclude=/" + kept.slice(name.length + 1)),
    "changed-count": ([current, previous]) => {
        const [now, before] = [fileMap(readJson(current)), fileMap(readJson(previous))];
        return [String([...new Set([...Object.keys(now), ...Object.keys(before)])].filter((name) => !receipts.same(receipts.own(now, name), receipts.own(before, name))).length)];
    },
    // deploy-release.sh validates the path here; quick-deploy.sh reads it --unvalidated and checks it itself.
    "pre-deploy-check": (args) => {
        const unvalidated = args[0] === "--unvalidated";
        const scope = readJson(args.at(-1));
        const value = Object.hasOwn(scope, "preDeployCheck") ? scope.preDeployCheck : "";
        // Python validated only a truthy value, and a truthy non-string could not be a path.
        const truthy = Array.isArray(value) ? value.length > 0 : isObject(value) ? Object.keys(value).length > 0 : Boolean(value);
        if (!unvalidated && truthy) {
            if (typeof value !== "string") throw new Error("Unsafe preDeployCheck path");
            const parts = receipts.segments(value);
            if (value.startsWith("/") || parts.includes("..") || parts.length < 3) throw new Error("Unsafe preDeployCheck path");
        }
        return [pythonText(value)];
    },
};

// Read the completed builder's list independently of the transferred files. Only bind verified production outputs.
async function attachFrontend([candidate]) {
    const { MANIFEST, reuseDecision } = await import("../../@vue-modules/vite/include/build-output.mjs");
    const receipt = receipts.verify(candidate);
    const frontend = readJson(0);
    if (!isObject(frontend) || !Object.keys(frontend).length) throw new Error("Missing frontend builds");
    for (const [key, expected] of Object.entries(frontend)) {
        if (!/^[\w-]+\/[\w-]+$/.test(key)) throw new Error("Invalid frontend build name");
        const outDir = path.join(candidate, "frontend", key);
        const { inputs, buildname, lang } = readJson(path.join(outDir, MANIFEST));
        if (key !== buildname + "/" + lang || inputs.lang !== lang || inputs.mode !== "production" || inputs.isProduction !== true || inputs.sourcemap !== false) {
            throw new Error("Invalid production build profile for " + key);
        }
        const fingerprint = createHash("sha256").update(JSON.stringify(inputs)).digest("hex");
        const result = await reuseDecision({ outDir, inputs, fingerprint, expected, fsi: fs.promises });
        if (!expected || !result.reuse) throw new Error("Cannot attach " + key + ": " + result.reason);
    }
    fs.writeFileSync(path.join(candidate, "receipt.json"), receipts.serializeReceipt({ ...receipt, frontend }));
    return ["Verified production frontend builds: " + Object.keys(frontend).length];
}

const commands = {
    "attach-frontend": attachFrontend,
    verify: ([candidate]) => ["Verified candidate: " + Object.keys(receipts.verify(candidate).files).length + " files"],
    "verify-deployed": ([candidate, project]) => {
        const resolved = fs.existsSync(project) ? fs.realpathSync(project) : path.resolve(project);
        return ["Deployed contents match receipt: " + receipts.verifyDeployed(candidate, resolved) + " files"];
    },
    // The host still runs on exactly the activated receipt's files: quick-deploy.sh restarts fewer threads only then.
    "verify-current": ([project]) => {
        const resolved = fs.realpathSync(project);
        return ["Deployed contents match the activated receipt: " + receipts.verifyDeployed(path.join(resolved, "runtime/releases"), resolved, "current-receipt.json") + " files"];
    },
    "system-packages": ([candidate, previous]) => receipts.systemPackageScripts(receipts.readReceipt(candidate), receipts.readPreviousReceipt(previous)),
    "quick-blockers": ([candidate, previous]) => quickVerdict(receipts.readReceipt(candidate), receipts.readPreviousReceipt(previous)).blockers,
    "quick-adopt": ([candidate, previous, project]) => quickAdopt(candidate, previous, project),
    ...readers,
};
const ARITY = { verify: 1, "verify-deployed": 2, "verify-current": 1, "attach-frontend": 1, "system-packages": 2, "quick-blockers": 2, "quick-adopt": 3, summary: 1, roots: 1, excludes: 2, "changed-count": 2 };
const USAGE =
    "usage: release-image.mjs prepare --framework DIR --application DIR --output DIR [--worktree] | describe --framework DIR --application DIR | " +
    Object.keys(commands).join(" | ");

function main(argv) {
    const [command, ...rest] = argv;
    if (command === "prepare") {
        const { values } = parseArgs({ args: rest, options: { framework: { type: "string" }, application: { type: "string" }, output: { type: "string" }, worktree: { type: "boolean" } } });
        if (!values.framework || !values.application || !values.output) throw Object.assign(new Error(USAGE), { usage: true });
        return [prepare(values)];
    }
    // The receipt prepare --worktree would write, printed instead of written (quick-deploy.sh's plan).
    if (command === "describe") {
        const { values } = parseArgs({ args: rest, options: { framework: { type: "string" }, application: { type: "string" } } });
        if (!values.framework || !values.application) throw Object.assign(new Error(USAGE), { usage: true });
        return [describeWorktree(values).slice(0, -1)];
    }
    const arity = command === "pre-deploy-check" ? (rest[0] === "--unvalidated" ? 2 : 1) : ARITY[command];
    if (!commands[command] || rest.length !== arity) throw Object.assign(new Error(USAGE), { usage: true });
    return commands[command](rest);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
    try {
        const lines = await main(process.argv.slice(2));
        if (lines.length) process.stdout.write(lines.join("\n") + "\n");
    } catch (error) {
        process.stderr.write("release-image: " + error.message + "\n");
        // As argparse did: a usage error exits 2, a refusal 1.
        process.exitCode = error.usage || String(error.code).startsWith("ERR_PARSE_ARGS") ? 2 : 1;
    }
}
