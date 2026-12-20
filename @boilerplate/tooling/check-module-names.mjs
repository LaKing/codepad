#!/usr/bin/env node
// @DOC Boot-free module-name uniqueness check — one module name may be offered by exactly one collection, across every repository.
// @gate-scope tree: the rule concerns the whole composition, so offline-gates.mjs --framework runs this on the root, application included.
//
// The rule this restates lives in @boilerplate/core/module-manager.mjs:386-448:
// `loadModuleCollection` keys `ModuleContext` by the module's directory NAME
// alone, so a second collection offering that name reaches `process.exit(72)`
// with one ß.error line on the way down. That is the FIRST place anyone learns
// the rule, and it is unreachable diagnostics — the tree that needs the answer
// is exactly the tree that cannot boot.
//
// Standalone by necessity: `ß.ModuleManager` only exists after `initThreads`,
// config and the logging core-loader (@boilerplate/thread.mjs:61-73), so there
// is no ß-free entry into `loadCollectionsBySuffix`. The discovery rules below
// are therefore a RESTATEMENT, and drift is a real risk. Three things pin it:
// the comment at module-manager.mjs's exit-72 branch pointing back here, the
// docs paragraph in @boilerplate/documentation.md § Creating Modules, and
// @system-modules/tester@dev/selftest@worker/module-name-check.mjs, which
// compares SUFFIXES and the scope expressions against the boot source as text.
//
// Usage:
//   node @boilerplate/tooling/check-module-names.mjs            # this project root
//   node @boilerplate/tooling/check-module-names.mjs <root>...  # multi-repository deployments
//
// Exit codes: 0 clean, 1 a name is taken more than once, 2 the tree could not
// be inventoried (an unreadable root, or a suffix-named entry that is not a
// directory — the boot crashes on that at module-manager.mjs:389, so reporting
// it as a pass would be a lie).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The collection suffixes the boot loads — @boilerplate/thread.mjs:85, the
// `for (const suffix of [...])` line. Exported so the selftest can pin this
// literal against that one: a fourth suffix there and a silent blind spot here
// is the drift this restatement risks.
export const SUFFIXES = ["general", "loaders", "modules"];

export const RULE = "module names are globally unique across every module collection (ModuleContext is keyed by name alone)";

// module-manager.mjs:340-351 classifyEntry — symlinks are resolved, and a
// dangling one degrades that entry only.
function kindOf (dir, name, entry) {
    if (!entry.isSymbolicLink()) return entry.isFile() ? "file" : entry.isDirectory() ? "dir" : "other";
    try {
        const stats = fs.statSync(path.join(dir, name));
        return stats.isFile() ? "file" : stats.isDirectory() ? "dir" : "other";
    } catch {
        return "dead";
    }
}

// module-manager.mjs:429-441 collectionNamefilter. The `@` at position 0 marks a
// factory collection, not thread specificity, so the search starts at 1. The
// slice drops the trailing "-" + suffix.
function collectionScope (collection, suffix) {
    const atIndex = collection.indexOf("@", 1);
    if (atIndex === -1) return null;
    return collection.slice(atIndex + 1, collection.length - suffix.length - 1);
}

// module-manager.mjs:401-405 — a whole module gated by run mode. Identity keeps
// the suffix (no strip), so `x@dev` and `x` are two names to the loader; two
// offers of `x@dev` are one name, colliding in dev and gated out in prod.
function modeOf (module) {
    const at = module.lastIndexOf("@");
    const suffix = at >= 0 ? module.slice(at + 1) : "";
    return (suffix === "dev" || suffix === "prod") ? suffix : "";
}

function suffixOf (collection) {
    return SUFFIXES.find((suffix) => collection.endsWith("-" + suffix)) ?? null;
}

// Every module directory the boot would consider, across every root. Failures
// are collected rather than thrown: an unreadable tree is a distinct verdict
// from a clean one, and both are worth reporting completely.
// readdir: a caller that plans for a release hides what the release does not carry (quick-plan-evidence.mjs receiptView).
export function inventory (roots, readdir = fs.readdirSync) {
    const entries = [];
    const warnings = [];
    const failures = [];
    let collections = 0;

    for (const root of roots) {
        let names;
        try {
            names = readdir(root);
        } catch (error) {
            failures.push("could not inventory " + root + ": " + (error.code ?? error.message));
            continue;
        }
        for (const collection of names.sort()) {
            const suffix = suffixOf(collection);
            if (suffix === null) continue;
            const collectionDir = path.join(root, collection);
            let stats;
            try {
                stats = fs.statSync(collectionDir);
            } catch (error) {
                failures.push("could not inventory " + collectionDir + ": " + (error.code ?? error.message));
                continue;
            }
            if (!stats.isDirectory()) {
                failures.push("could not inventory " + collectionDir + ": not a directory");
                continue;
            }
            let children;
            try {
                children = readdir(collectionDir, { withFileTypes: true });
            } catch (error) {
                failures.push("could not inventory " + collectionDir + ": " + (error.code ?? error.message));
                continue;
            }
            collections += 1;
            const thread = collectionScope(collection, suffix);
            for (const child of children) {
                const kind = kindOf(collectionDir, child.name, child);
                if (kind === "dead") {
                    let target = "?";
                    try { target = fs.readlinkSync(path.join(collectionDir, child.name)); } catch { /* unreadable link */ }
                    warnings.push("dangling symlink skipped in " + collection + ": " + child.name + " → " + target);
                    continue;
                }
                if (kind !== "dir") continue;
                entries.push({ root, collection, module: child.name, thread });
            }
        }
    }

    return { entries, collections, warnings, failures };
}

// Name equality alone, regardless of collection thread scope: the owner states
// the invariant globally ("Module names are globally unique across every
// @-collection"), and the boot's scope filter explains why a disjoint pair does
// not exit 72 today — it does not narrow the rule. The scope survives only to
// classify the DIAGNOSTIC, so the tool never claims a boot failure that will
// not happen.
export function findCollisions (entries) {
    const byName = new Map();
    for (const entry of entries) {
        if (!byName.has(entry.module)) byName.set(entry.module, []);
        byName.get(entry.module).push(entry);
    }
    return [...byName.entries()]
        .filter(([, group]) => group.length > 1)
        .map(([module, group]) => ({ module, group }))
        .sort((a, b) => (a.module < b.module ? -1 : a.module > b.module ? 1 : 0));
}

// Stated per PAIR, never per group: a name offered by an unscoped collection,
// an @login-scoped one and an @admin-scoped one holds all three relations at
// once, and no single clause is true of that group.
export function classifyPair (a, b, mode) {
    if (a.thread !== null && b.thread !== null && a.thread !== b.thread) {
        return "disjoint thread scopes (@" + a.thread + ", @" + b.thread + ") — never co-load, but module names are globally unique by rule";
    }
    const thread = a.thread ?? b.thread;
    const scope = thread === null ? "co-load on every thread" : "co-load on thread " + thread;
    if (mode === "") return scope + "; exits 72 at boot";
    // A mode-gated pair never reaches ModuleContext.has in the other mode
    // (module-manager.mjs:401-405 pushes both onto GatedModules and continues),
    // so an unqualified "exits 72 at boot" would be false where it is read.
    return scope + " of a " + mode + "-mode boot; exits 72 there, while the other run mode gates both modules out";
}

function displayPath (entry, bare) {
    return bare ? entry.collection + "/" + entry.module : path.join(entry.root, entry.collection, entry.module);
}

export function report (roots, bare) {
    const { entries, collections, warnings, failures } = inventory(roots);
    const out = [];
    const err = [...warnings];

    if (failures.length > 0) {
        err.push(...failures);
        err.push("module-names: the tree could not be vetted — this is not a pass");
        return { code: 2, out, err };
    }

    const collisions = findCollisions(entries);
    if (collisions.length === 0) {
        out.push("module-names OK (" + entries.length + " modules in " + collections + " collections)");
        return { code: 0, out, err };
    }

    for (const { module, group } of collisions) {
        const sorted = [...group].sort((a, b) => (displayPath(a, bare) < displayPath(b, bare) ? -1 : 1));
        const paths = sorted.map((entry) => displayPath(entry, bare));
        // "taken N times", not "by N collections": naming one root twice on the
        // command line offers every module twice from the SAME collection, and
        // the boot exits 72 on it just the same.
        out.push('module name "' + module + '" is taken ' + sorted.length + " times: " + paths.join(", "));
        const mode = modeOf(module);
        for (let i = 0; i < sorted.length; i++) {
            for (let j = i + 1; j < sorted.length; j++) {
                out.push("  " + paths[i] + " + " + paths[j] + " — " + classifyPair(sorted[i], sorted[j], mode));
            }
        }
        out.push("  " + RULE);
    }
    out.push("module-names FAILED (" + collisions.length + " name(s) taken more than once)");
    return { code: 1, out, err };
}

// True whenever this file IS the process entry, symlinks on the invocation path
// included. Node resolves the ESM main entry to its REALPATH while argv[1] keeps
// the path as typed, so a plain `import.meta.url === pathToFileURL(argv[1]).href`
// is false through an uplinked `@boilerplate` — the normal deployment topology,
// where the CLI body would then never run and the gate would silently pass.
function isEntryPoint () {
    const invoked = process.argv[1];
    if (typeof invoked !== "string" || invoked === "") return false;
    try {
        return fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(path.resolve(invoked));
    } catch {
        return false;
    }
}

if (isEntryPoint()) {
    const args = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
    const { code, out, err } = report(args.length > 0 ? args : [process.cwd()], args.length === 0);
    for (const line of err) process.stderr.write(line + "\n");
    for (const line of out) process.stdout.write(line + "\n");
    process.exit(code);
}
