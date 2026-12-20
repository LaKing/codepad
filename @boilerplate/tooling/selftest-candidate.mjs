// @DOC What an affected run reads from the files of the candidate: the source snapshot with the content of its modules (also the form of a baseline), the stored results and the receipt.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { moduleContent, RESULTS_FILE } from "./module-content.mjs";
import { replyValue } from "./selftest-resource-files.mjs";
import { snapshotTree } from "./selftest-diff.mjs";
import { publicPath } from "./selftest-paths.mjs";

// A snapshotTree() result with `content`, the module checksums and direct dependencies that scopeOf() compares.
// Decision: a baseline is this document and not a release receipt. A receipt has the checksum of each file but no
// dependencies, and the dependents of a module that is gone are known only from the tree that still had it.
// The content is a second read of the tree, so the snapshot is taken again after it. A warning makes a baseline
// incomplete and a candidate unbounded: an edit during the read never gives an empty change.
export function captureTree({ root, application, parser }) {
    const tree = snapshotTree({ root, application });
    const warnings = [...tree.warnings];
    let content = null;
    try {
        content = moduleContent(root, parser);
    } catch (err) {
        // "<file>: <reason>" for a file that does not parse; the name of a file in documents/ can be the name of a person.
        const file = err.cause ? err.message.slice(0, -(err.cause.message.length + 2)) : null;
        warnings.push("the content of the modules could not be read: " + (file === null ? (err.code ?? err.message) : publicPath(file) + " does not parse"));
    }
    if (snapshotTree({ root, application }).digest !== tree.digest) warnings.push("the tree changed while it was read");
    return { ...tree, warnings, content };
}

// The stored result of a module: undefined when it has none, and an object that invalid() calls unreadable when it is damaged.
export function storedResult(root, module) {
    const file = path.join(root, module, RESULTS_FILE);
    if (!fs.existsSync(file)) return undefined;
    try {
        return JSON.parse(fs.readFileSync(file, "utf8")) ?? {};
    } catch {
        return {};
    }
}

export function sha256OfFile(file) {
    if (!file || !fs.existsSync(file)) return null;
    return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

// A thread registry file, also as the CLI printed it. One that cannot be used has `failures`, as a declaration that cannot be
// read (selftest-discovery.mjs), so the inventory is incomplete and names it. The text never quotes the parser, which quotes the file.
export function readRegistry(file) {
    const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
    const refused = (why) => ({ threads: {}, failures: ["unusable thread registry " + file + ": " + why] });
    let registry;
    try {
        registry = JSON.parse(replyValue(fs.readFileSync(file, "utf8")));
    } catch {
        return refused("it could not be read as JSON");
    }
    if (!isObject(registry) || !isObject(registry.threads)) return refused("it has no `threads` object");
    return { dev: registry.dev, threads: registry.threads };
}
