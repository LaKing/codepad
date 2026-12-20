// @DOC Stage base dependency check (stage-instance.sh deps-check): whether the base instance's dependency manifests are the ones its release receipt records, and whose dependency sync stands if not.
import fs from "node:fs";
import path from "node:path";
import { codePointCompare, own, readPreviousReceipt, segments, sha256File, stringList } from "./release-receipt.mjs";

// Usage: node stage-deps-receipt.mjs <base> <verify-result>, where verify-result is "ok" or the failure of
// `dependencies.sh verify` that stage-instance.sh ran inside the base. Prints readable lines, then one JSON line.
// Exit 0 match, 8 mismatch, 1 unknown (no readable receipt and no sync state), 2 usage.
// Decision: `match` is the only state that needs proof, so every gap in the proof is a named deviation, never a
// silent pass. A manifest the receipt does not list cannot be vouched for by it, wherever it lies: `unrecorded`
// inside a receipt root, `unreleased` outside every root (the release does not carry it; an application's
// frontend/ manifest is carried as root files since release-scope.mjs applicationManifests, so only a receipt
// from an older release leaves it out). A base that owns such a file therefore never reports `match`, and says why.

// The manifests stage-instance-lib.sh manifest_differences compares (the set create refuses and sync-deps installs),
// found with the same pruning. Change both together.
const MANIFESTS = new Set(["package.json", "package-lock.json", "npm.sh", "dnf.sh"]);
const PRUNED = new Set(["node_modules", "runtime", "datastore", ".git"]);
const isManifest = (rel) => MANIFESTS.has(path.posix.basename(rel)) || rel === "@boilerplate/node-version";

// Decision: links are followed, by the path they are reached under, because dependencies.mjs reads through them (a
// frontend/ that links elsewhere is still the frontend manifest it verifies). Not deduplicated by target: the same
// file under a second path is a second manifest to the verifier. Only a link back into its own ancestors is not
// entered again (it would never end), and a manifest-named link that resolves to nothing is reported, not skipped.
function activeManifests(base) {
    const found = [];
    const unresolvable = [];
    const walk = (relative, ancestors) => {
        for (const entry of fs.readdirSync(path.join(base, relative), { withFileTypes: true })) {
            const rel = relative ? relative + "/" + entry.name : entry.name;
            const stat = entry.isSymbolicLink() ? fs.statSync(path.join(base, rel), { throwIfNoEntry: false }) : entry;
            if (!stat) {
                if (isManifest(rel)) unresolvable.push(rel);
            } else if (stat.isDirectory() && !PRUNED.has(entry.name)) {
                const real = fs.realpathSync(path.join(base, rel));
                if (!ancestors.includes(real)) walk(rel, [...ancestors, real]);
            } else if (stat.isFile() && isManifest(rel)) found.push(rel);
        }
    };
    walk("", [fs.realpathSync(base)]);
    return { found: found.sort(codePointCompare), unresolvable };
}

// The marker stage-instance-sync.sh publishes: owner=, candidate=, time=, file=<sha256> <relative path>.
function readMarker(file) {
    if (!fs.existsSync(file)) return null;
    const marker = { owner: null, time: null, files: [] };
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
        const [, key, value] = /^([a-z]+)=(.*)$/.exec(line) ?? [];
        if (key === "owner" || key === "time") marker[key] ??= value;
        if (key === "file") marker.files.push(value.replace(/^[0-9a-f]+ /, ""));
    }
    return marker;
}

function check(base, verified) {
    const receiptFile = path.join(base, "runtime/releases/current-receipt.json");
    const state = path.join(base, "runtime/stage-sync");
    const marker = readMarker(path.join(state, "marker"));
    const deviating = new Map();
    const deviate = (rel, reason) => deviating.has(rel) || deviating.set(rel, reason);
    let receipt = null;
    let receiptProblem = null;
    try {
        receipt = readPreviousReceipt(receiptFile);
        if (!receipt) receiptProblem = "no release receipt at " + receiptFile;
    } catch (error) {
        receiptProblem = "unreadable release receipt: " + error.message;
    }
    if (receipt) {
        const collections = new Set(stringList(receipt.collections, "collections"));
        const rootFiles = new Set(stringList(receipt.rootFiles, "rootFiles"));
        for (const rel of Object.keys(receipt.files).filter(isManifest).sort(codePointCompare)) {
            const file = path.join(base, ...segments(rel));
            if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) deviate(rel, "missing");
            else if (sha256File(file) !== receipt.files[rel].sha256) deviate(rel, "changed");
        }
        const active = activeManifests(base);
        for (const rel of active.unresolvable) deviate(rel, "unresolvable-link");
        for (const rel of active.found) {
            if (own(receipt.files, rel)) continue;
            deviate(rel, collections.has(segments(rel)[0]) || rootFiles.has(rel) ? "unrecorded" : "unreleased");
        }
    }
    for (const rel of marker?.files ?? []) deviate(rel, "synced");
    // A sync writes own/ and `pending` before it touches the base and removes `pending` once the marker stands: a
    // pending record, or state without a marker, is a sync that stopped in between.
    if (fs.existsSync(path.join(state, "pending")) || (!marker && fs.existsSync(state))) deviate("runtime/stage-sync", "interrupted-sync");
    // What a revert could not undo (stage-instance-sync-steps.sh): "<system|package|tree> <owner> <time> <rel>", where
    // rel is a path, or for `package` a system package name (name.arch) a sync's dnf.sh added.
    const ledger = path.join(base, "runtime/stage-sync-unrestored");
    for (const line of fs.existsSync(ledger) ? fs.readFileSync(ledger, "utf8").split("\n") : []) {
        const [kind, , , rel] = line.split(" ");
        if (kind === "system") deviate(rel, "system-packages");
        if (kind === "package") deviate(rel, "added-package");
        if (kind === "tree") deviate(rel + "/node_modules", "orphaned-tree");
    }
    const installed = verified === "ok" ? true : verified;
    const status = !receipt && !marker && !deviating.size ? "unknown" : receipt && !marker && !deviating.size && installed === true ? "match" : "mismatch";
    return {
        status,
        receipt: receipt ? sha256File(receiptFile) : null,
        receiptProblem,
        owner: marker?.owner ?? null,
        since: marker?.time ?? null,
        deviating: [...deviating].map(([rel, reason]) => ({ path: rel, reason })),
        installed,
    };
}

if (process.argv.length !== 4) {
    process.stderr.write("usage: node stage-deps-receipt.mjs <base> <verify-result>\n");
    process.exit(2);
}
const result = check(path.resolve(process.argv[2]), process.argv[3]);
const lines = [result.receipt ? "receipt: " + result.receipt.slice(0, 16) : "receipt: " + result.receiptProblem];
for (const { path: rel, reason } of result.deviating) lines.push(reason + " " + rel);
lines.push(result.owner ? "owner: " + result.owner + " since " + result.since : "owner: none");
lines.push("installed: " + (result.installed === true ? "verified" : result.installed.replaceAll("\n", " | ")));
lines.push("dependencies: " + result.status);
delete result.receiptProblem;
console.log(lines.join("\n"));
console.log(JSON.stringify({ event: "stage-instance-deps-check", ...result }));
process.exitCode = { match: 0, mismatch: 8, unknown: 1 }[result.status];
