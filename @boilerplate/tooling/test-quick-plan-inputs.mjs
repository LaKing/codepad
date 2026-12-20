// @DOC Offline regression of the quick-deploy plan's inputs: describe writes nothing and equals the receipt prepare writes; the planner's tree must equal that receipt before and after it runs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { loadParser } from "./import-specifiers.mjs";
import { describeWorktree } from "./release-worktree.mjs";
import { inputMismatch, receiptView } from "./quick-plan-evidence.mjs";
import { advise } from "./quick-plan.mjs";
import { fixture, put, release, withScratch } from "./release-test-fixtures.mjs";

// Without the framework's acorn the parser comes from Node's internals, so the test runs itself again with them.
if (loadParser() === null && !process.execArgv.includes("--expose-internals")) {
    const child = spawnSync(process.execPath, ["--expose-internals", ...process.argv.slice(1)], { stdio: "inherit" });
    process.exit(child.status ?? 1);
}

const LOADER = "App-modules/runner/module.mjs";
const JOB = "App-modules/alpha/run@worker/job.mjs";
const FILES = {
    [LOADER]: 'export default function () {\n    this.loadTargetDirectories("run");\n}\n',
    [JOB]: "export default 1;\n",
    "App-modules/alpha/module.mjs": "export default {};\n",
};
const REGISTRY = { dev: true, threads: { worker: { lifecycle: "service", roles: {} } } };
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const filesOf = (text) => JSON.parse(text).files;

// Every entry under a directory with its type, mode, size, mtime and content hash: what "writes nothing" compares.
function snapshot(directory) {
    const out = [];
    const visit = (dir) => {
        for (const name of fs.readdirSync(dir).sort()) {
            const abs = path.join(dir, name);
            const stat = fs.lstatSync(abs);
            out.push(
                [
                    path.relative(directory, abs),
                    stat.mode,
                    stat.size,
                    stat.mtimeMs,
                    stat.isFile() ? sha256(fs.readFileSync(abs)) : stat.isSymbolicLink() ? fs.readlinkSync(abs) : "",
                ].join(" "),
            );
            if (stat.isDirectory()) visit(abs);
        }
    };
    visit(directory);
    return out.join("\n");
}

let ran = 0;
withScratch((root) => {
    const repos = fixture(root, { files: FILES });
    const { application } = repos;
    const at = (name) => path.join(application, name);

    // Dirty, untracked and executable files: describe gives the bytes prepare writes, and writes nothing itself.
    put(at(JOB), "export default 2;\n");
    put(at("App-modules/alpha/run@worker/new.mjs"), "export default 3;\n");
    put(at("App-modules/alpha/tool.sh"), "#!/bin/bash\n");
    fs.chmodSync(at("App-modules/alpha/tool.sh"), 0o755);
    const before = [snapshot(repos.framework), snapshot(application)];
    const described = describeWorktree(repos);
    assert.deepEqual([snapshot(repos.framework), snapshot(application)], before, "describe leaves both repositories, .git included, unchanged");
    ran++;
    const prepared = release(repos, root, true);
    assert.equal(described, fs.readFileSync(path.join(prepared.candidate, "receipt.json"), "utf8"), "describe prints the bytes prepare writes");
    assert.equal(filesOf(described)["App-modules/alpha/tool.sh"].mode, prepared.receipt.files["App-modules/alpha/tool.sh"].mode, "the executable mode is in both");
    ran++;
    const files = filesOf(described);
    assert.equal(inputMismatch(application, files), null, "the planner's tree equals the receipt");
    ran++;

    // A difference made after describe ran: each makes the inputs unequal.
    const differences = [
        [
            "receipted loader moved away",
            () => fs.renameSync(at(LOADER), path.join(root, "away.mjs")),
            () => fs.renameSync(path.join(root, "away.mjs"), at(LOADER)),
            "in the candidate receipt but missing",
        ],
        ["file edited", () => put(at(JOB), "export default 4;\n"), () => put(at(JOB), "export default 2;\n"), "differs from the candidate receipt"],
        [
            "empty patterns directory",
            () => fs.mkdirSync(at("App-modules/alpha/patterns/custom.mjs"), { recursive: true }),
            () => fs.rmSync(at("App-modules/alpha/patterns"), { recursive: true }),
            "directory holds no receipted file",
        ],
        [
            "FIFO",
            () => execFileSync("mkfifo", [at("App-modules/alpha/run@worker/pipe.mjs")]),
            () => fs.rmSync(at("App-modules/alpha/run@worker/pipe.mjs")),
            "not a regular file or directory",
        ],
    ];
    for (const [label, make, undo, why] of differences) {
        make();
        assert.match(inputMismatch(application, files) ?? "null", new RegExp("\\(" + why + "\\)"), label);
        undo();
        assert.equal(inputMismatch(application, files), null, label + ": undone");
        ran++;
    }

    // A file git ignores: the planner reads it, the release does not carry it.
    put(at(".gitignore"), "/App-modules/alpha/ignored.mjs\n");
    put(at("App-modules/alpha/ignored.mjs"), "export default 5;\n");
    assert.equal(describeWorktree(repos), described, "an ignored file is not carried");
    assert.match(inputMismatch(application, files), /^App-modules\/alpha\/ignored\.mjs \(not in the candidate receipt\)/, "ignored loader");
    assert.equal(inputMismatch(application, files, receiptView(application, files)), null, "the release's own view leaves it out");
    fs.rmSync(at("App-modules/alpha/ignored.mjs"));
    fs.rmSync(at(".gitignore"));
    ran++;

    // After the loader came back, prepare images the same receipt describe printed.
    assert.equal(sha256(fs.readFileSync(path.join(release(repos, root, true).candidate, "receipt.json"))), sha256(described), "prepare after restore gives the described receipt");
    ran++;

    // A tree that changes while the planner runs: the after-check makes every line unknown.
    const deployed = Buffer.from(JSON.stringify({ ...JSON.parse(described), files: Object.fromEntries(Object.entries(files).filter(([name]) => name !== JOB)) }));
    const evidence = [
        "quick-evidence 2",
        "baseline current-receipt=" + sha256(deployed) + " activation-pending=none activation-failed=none",
        "registry " + JSON.stringify(REGISTRY),
        "receipt " + deployed.toString("base64"),
        "formats unavailable not asked by this case",
    ].join("\n");
    const planner = ({ paths }) => {
        fs.renameSync(at(LOADER), path.join(root, "away.mjs"));
        return { action: "plan", args: paths.map((arg) => ({ arg, threads: ["worker"], why: "injected" })), reasons: [] };
    };
    const text = advise({ root: application, candidate: Buffer.from(described), evidence }, { plan: planner });
    fs.renameSync(path.join(root, "away.mjs"), at(LOADER));
    assert.match(text, /^all lines unknown: planner input changed while planning: App-modules\/runner\/module\.mjs \(in the candidate receipt but missing\)$/m, text);
    assert.match(text, /^A App-modules\/alpha\/run@worker\/job\.mjs -> unknown \(all lines unknown; planner names worker via injected\)$/m, text);
    ran++;
    const control = advise(
        { root: application, candidate: Buffer.from(described), evidence },
        { plan: ({ paths }) => ({ action: "plan", args: paths.map((arg) => ({ arg, threads: ["worker"], why: "injected" })), reasons: [] }) },
    );
    assert.match(control, /^A App-modules\/alpha\/run@worker\/job\.mjs -> worker \(injected\)$/m, "control: an unchanged tree prints the host\n" + control);
    ran++;

    // A build output git ignores, as a mobile application's: nested files, and a module entry the planner could not parse.
    const real = advise({ root: application, candidate: Buffer.from(described), evidence });
    put(at(".gitignore"), "/App-modules/app/\n");
    put(at("App-modules/app/build/host/index.js"), "export default (\n");
    put(at("App-modules/app/module.mjs"), "export default (\n");
    assert.equal(describeWorktree(repos), described, "the build output is not carried");
    const excluded = advise({ root: application, candidate: Buffer.from(described), evidence });
    assert.equal(excluded, real, "an excluded artifact changes no line of the plan");
    assert.equal(excluded.split("\n").at(-1), "restart scoped: wave 1 worker", excluded);
    ran++;
});
assert.equal(ran, 12, "every case ran");
console.log("quick plan inputs: " + ran + " cases passed");
