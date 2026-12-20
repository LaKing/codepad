// @DOC The allow-lists of check-module-dirs.mjs: the framework's reviewed check-module-dirs.allow.txt and an application's own module-dirs.allow.txt at its root.
//
// The framework list covers every module, so its shared conventions (include/, tooling/, …) hold in
// an application too. An application list covers only the application's own modules of the root it
// sits in: a framework directory is fixed or reviewed in the framework, never accepted per application.
//
// Ownership is declared by framework-collections.txt beside this file: a collection is the
// framework's when that list names it, and the application's otherwise. The list lives inside
// @boilerplate, so it travels with every copy of the framework and needs neither the application's
// deployment-scope.json nor a naming or layout rule (an application collection may be `@`-named, and
// a flattened copy puts every collection beside @boilerplate). The list is kept current by
// collectionDrift: in the framework checkout the check fails when it differs from the collections
// Git tracks or would track there.

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const TOOLING = path.dirname(fs.realpathSync(fileURLToPath(import.meta.url)));
const FRAMEWORK_ROOT = path.dirname(path.dirname(TOOLING));
export const FRAMEWORK_FILE = path.join(TOOLING, "check-module-dirs.allow.txt");
export const APPLICATION_FILE = "module-dirs.allow.txt";
const COLLECTIONS_NAME = "framework-collections.txt";
export const COLLECTIONS_FILE = path.join(TOOLING, COLLECTIONS_NAME);
const COLLECTION = /^[^\s/]+-(?:general|loaders|modules)$/;

// Collection name → line; a line that is not a collection name makes the declaration unreadable.
export function readFrameworkCollections(file = COLLECTIONS_FILE) {
    const declared = new Map();
    for (const [index, text] of fs.readFileSync(file, "utf8").split("\n").entries()) {
        const line = text.trim();
        if (line === "" || line.startsWith("#")) continue;
        if (!COLLECTION.test(line)) throw new Error("line " + (index + 1) + " is not a collection name: " + line);
        declared.set(line, index + 1);
    }
    return declared;
}

// Only in the framework checkout: the root is the Git top level holding the real @boilerplate and
// has no application list. A copy without Git (a deployment) has nothing to compare against.
function collectionDrift(root, declared) {
    if (fs.realpathSync(root) !== FRAMEWORK_ROOT || fs.existsSync(path.join(root, APPLICATION_FILE))) return [];
    const top = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: root, encoding: "utf8" });
    if (top.status !== 0 || fs.realpathSync(top.stdout.trim()) !== FRAMEWORK_ROOT) return [];
    const files = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 });
    if (files.status !== 0) throw new Error("git ls-files failed in " + root);
    const tracked = new Set(files.stdout.split("\0").map((file) => file.split("/")[0]).filter((name) => COLLECTION.test(name)));
    const drift = [];
    for (const [name, line] of declared) if (!tracked.has(name)) drift.push({ line, text: "declares " + name + ", which the framework checkout does not have; remove it" });
    for (const name of [...tracked].sort()) if (!declared.has(name)) drift.push({ line: 1, text: "does not declare the framework collection " + name + "; add it" });
    return drift;
}

// One "<entry> <reason>" per line; <entry> is <dir> (any module) or <module>/<dir>.
export function readAllowList(file) {
    const entries = [];
    const lines = fs.readFileSync(file, "utf8").split("\n");
    for (const [index, text] of lines.entries()) {
        const line = text.trim();
        if (line === "" || line.startsWith("#")) continue;
        const [entry, ...reason] = line.split(/\s+/);
        const slash = entry.indexOf("/");
        const module = slash < 0 ? null : entry.slice(0, slash);
        entries.push({ entry, line: index + 1, reason: reason.join(" "), module, dir: entry.slice(slash + 1), used: 0 });
    }
    return entries;
}

// Paths listed in deployment-scope.json preservedCollectionPaths are intentionally omitted from deployed trees,
// so a framework allow-list entry pointing to one is expected to match nothing on that deployed host.
// Resolve each collection's real parent root as well, because offline-gates --framework scans a temporary symlink view.
function readPreservedPaths(roots, modules) {
    const candidateRoots = new Set(roots);
    for (const { root, collection } of modules) {
        try {
            candidateRoots.add(path.dirname(fs.realpathSync(path.join(root, collection))));
        } catch {
            // Unreadable trees are reported elsewhere.
        }
    }
    const preserved = new Set();
    for (const root of candidateRoots) {
        const file = path.join(root, "deployment-scope.json");
        if (!fs.existsSync(file)) continue;
        try {
            const scope = JSON.parse(fs.readFileSync(file, "utf8"));
            for (const entry of scope?.preservedCollectionPaths ?? []) {
                if (typeof entry === "string" && entry.trim() !== "") preserved.add(entry.replace(/\/+$/, ""));
            }
        } catch {
            // Invalid deployment-scope.json is caught by deployment tooling; keep strict check here.
        }
    }
    return preserved;
}

// The framework list is required; an application list is optional (the framework checkout has none).
// Each list carries `covers` (the modules it may accept), `present` for its stale-entry rule and
// `foreign`, the framework modules of its root that an application list must not name. The framework
// list also carries `drift`, the framework-collections.txt findings.
export function readAllowLists(roots, modules, failures, frameworkFile = FRAMEWORK_FILE) {
    const lists = [];
    const preservedPaths = readPreservedPaths(roots, modules);
    const moduleCollections = new Map();
    for (const { collection, module } of modules) {
        if (!moduleCollections.has(module)) moduleCollections.set(module, new Set());
        moduleCollections.get(module).add(collection);
    }
    let declared;
    let drift;
    try {
        declared = readFrameworkCollections();
        drift = roots.flatMap((root) => collectionDrift(root, declared));
    } catch (error) {
        failures.push((declared ? "could not compare " : "could not read ") + COLLECTIONS_FILE + ": " + (error.code ?? error.message));
        return lists;
    }
    try {
        const entries = readAllowList(frameworkFile);
        lists.push({ file: frameworkFile, root: null, entries, drift, covers: () => true, present: new Set(modules.map((m) => m.module)), foreign: new Set(), preservedPaths, moduleCollections });
    } catch (error) {
        failures.push("could not read " + frameworkFile + ": " + (error.code ?? error.message));
    }
    for (const root of roots) {
        const file = path.join(root, APPLICATION_FILE);
        let entries;
        try {
            entries = readAllowList(file);
        } catch (error) {
            if (error.code !== "ENOENT") failures.push("could not read " + file + ": " + (error.code ?? error.message));
            continue;
        }
        const covers = (m) => m.root === root && !declared.has(m.collection);
        const own = modules.filter((m) => m.root === root);
        const present = new Set(own.filter(covers).map((m) => m.module));
        lists.push({ file, root, entries, covers, present, foreign: new Set(own.filter((m) => !covers(m)).map((m) => m.module)), preservedPaths, moduleCollections });
    }
    return lists;
}

// The first entry, framework list first, that accepts <dir> in this module.
export function allowEntry(lists, owner, dir) {
    for (const list of lists) {
        if (!list.covers(owner)) continue;
        const entry = list.entries.find((a) => a.dir === dir && (a.module === null || a.module === owner.module));
        if (entry) return entry;
    }
    return undefined;
}

// An application composes a subset of the framework collections, so a framework <module>/<dir>
// entry is stale only where its module is in the tree; an application entry always is.
export function reportEntries(lists, rules, out) {
    for (const list of lists) {
        const declaration = path.join(path.dirname(list.file), COLLECTIONS_NAME);
        for (const { line, text } of list.drift ?? []) out.push(declaration + ":" + line + " " + text);
        for (const entry of list.entries) {
            const at = list.file + ":" + entry.line + " allow-list entry " + entry.entry;
            const wired = rules.find((rule) => rule.test.test(entry.dir));
            const preserved =
                entry.module !== null &&
                [...(list.moduleCollections?.get(entry.module) ?? [])].some((collection) => list.preservedPaths?.has(collection + "/" + entry.module + "/" + entry.dir));
            const absent = entry.used === 0 && !preserved && (list.root !== null || entry.module === null || list.present.has(entry.module));
            if (entry.reason === "") out.push(at + " has no reason");
            if (wired) out.push(at + " is wired by a loader (" + wired.source + "); remove it");
            else if (list.foreign.has(entry.module)) out.push(at + " names a framework module; an application list covers only its own modules");
            else if (absent) out.push(at + " matches no directory; remove it");
        }
    }
}
