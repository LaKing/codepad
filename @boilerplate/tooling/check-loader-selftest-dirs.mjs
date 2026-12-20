#!/usr/bin/env node
// @DOC Boot-free check that no module of a collection that loads before the directory loaders (@boilerplate-loaders, and every -general collection) carries a directory one of them would wire (selftest/, fun/, run/, store/, hooks/, rpc/, aid/, documents/), which the boot would silently never register.
//
// The convention is in @boilerplate-loaders/documentation.md (Loader Execution Order): a directory loader
// is a module of @boilerplate-loaders, and it wires only the modules that load after it registered.
// The -general collections load a whole phase earlier and the loader modules beside it, so such a
// directory there is ignored without a word: a selftest/ holds coverage that does not exist, a fun/ or
// run/ publishes nothing on `this`, a hooks/ handler is never called. The check began with selftest/
// (hence its name) and covers every directory loader now.
// The rule is the one of the deployment test
// @system-modules/tester@dev/selftest@worker/loader-selftest-placement.mjs: a directory whose name
// matches UNWIRED_DIR directly inside a module of such a collection. A loader module named `selftest`
// or `fun` is a module, not a directory inside one, so it is not a violation. Tests guarding these
// modules live in @system-modules/tester@dev/selftest@worker/; code they share goes to include/.
//
// Not covered: config/ is read for these modules too (the config loader's post-pass over the modules
// already loaded), and the pattern definition directories (basedata/, …) are named by patterns/ files.
//
// Every loader module counts, also one that sorts after `selftest`: which modules the loader still
// reaches is an ordering detail, and a rule that follows it would flip when a module is renamed.
//
// The modules are check-module-names.mjs's inventory, filtered by precedesSelftestLoader. A directory
// symlink counts as a directory, as the inventory resolves module symlinks; the deployment test sees
// only real directories, so this check is the stricter one.
//
// Usage:
//   node @boilerplate/tooling/check-loader-selftest-dirs.mjs            # this project root
//   node @boilerplate/tooling/check-loader-selftest-dirs.mjs <root>...  # multi-repository deployments
//
// Exit codes: 0 clean, 1 a violation (each directory printed as <path>:1, the doc-coverage form,
// since a directory has no line), 2 the tree could not be inventoried, a module could not be read,
// or no @boilerplate-loaders module was found (not a pass).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inventory } from "./check-module-names.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
export const COLLECTION = "@boilerplate-loaders";
// The directory loaders of @boilerplate-loaders, config excepted: their base names with any @<suffix>, and
// documents/ (which has no suffix variants).
export const UNWIRED_DIR = /^(?:selftest|fun|run|store|hooks|rpc|aid)(?:@|$)|^documents$/;

// A collection none of whose modules the selftest loader wires: its own, and every collection of the
// phase before it (core/module-manager.mjs loadCollectionsBySuffix: "general", then "loaders"), the
// thread-specific ones (name@thread-general) included.
export function precedesSelftestLoader(collection) {
    return collection === COLLECTION || collection.endsWith("-general");
}

export function isDirectory(dir, entry) {
    if (entry.isDirectory()) return true;
    if (!entry.isSymbolicLink()) return false;
    try {
        return fs.statSync(path.join(dir, entry.name)).isDirectory();
    } catch {
        return false; // a dangling symlink loads nothing
    }
}

export function findViolations(roots, bare) {
    const { entries, failures } = inventory(roots);
    const modules = entries.filter((entry) => precedesSelftestLoader(entry.collection));
    const violations = [];
    for (const { root, collection, module } of modules) {
        const dir = path.join(root, collection, module);
        let children;
        try {
            children = fs.readdirSync(dir, { withFileTypes: true });
        } catch (error) {
            failures.push("could not read " + dir + ": " + (error.code ?? error.message));
            continue;
        }
        for (const child of children) {
            if (!UNWIRED_DIR.test(child.name) || !isDirectory(dir, child)) continue;
            violations.push(bare ? collection + "/" + module + "/" + child.name : path.join(dir, child.name));
        }
    }
    return { modules: modules.length, loaders: modules.filter((entry) => entry.collection === COLLECTION).length, violations: violations.sort(), failures };
}

export function report(scan) {
    const { modules, loaders, violations, failures } = scan;
    const out = violations.map((dir) => dir + ":1 a module that loads before the directory loaders carries a directory none of them will wire");
    if (failures.length > 0 || loaders === 0) {
        const err = [...failures];
        if (loaders === 0) err.push("no " + COLLECTION + " module found");
        err.push("loader-selftest-dirs: the tree could not be vetted — this is not a pass");
        return { code: 2, out, err };
    }
    if (violations.length === 0) return { code: 0, out: ["loader-selftest-dirs OK (" + modules + " modules of " + COLLECTION + " and the -general collections)"], err: [] };
    out.push("loader-selftest-dirs FAILED (" + violations.length + " director" + (violations.length === 1 ? "y" : "ies") + ")");
    out.push("  these modules load before the directory loaders; move tests to @system-modules/tester@dev/selftest@worker/ and shared code to include/");
    return { code: 1, out, err: [] };
}

// Same entry-point test as check-module-names.mjs: argv[1] keeps the typed path while the ESM main
// entry is a realpath, so an uplinked @boilerplate would otherwise skip the CLI body and pass silently.
function isEntryPoint() {
    const invoked = process.argv[1];
    if (typeof invoked !== "string" || invoked === "") return false;
    try {
        return SELF === fs.realpathSync(path.resolve(invoked));
    } catch {
        return false;
    }
}

if (isEntryPoint()) {
    const args = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
    const { code, out, err } = report(findViolations(args.length > 0 ? args : [process.cwd()], args.length === 0));
    for (const line of err) process.stderr.write(line + "\n");
    for (const line of out) process.stdout.write(line + "\n");
    process.exit(code);
}
