#!/usr/bin/env node
// @DOC Boot-free check that every module .mjs file opens with a @DOC comment, the line the generated file tables are built from.
//
// The convention is in @boilerplate/documentation.md (Creating Modules, module.md content contract).
// The rule is not restated: the files and the test come from uncoveredFiles in
// @system-modules/documentation/run/checkDocCoverage.mjs, the doctag thread's advisory report
// (runtime/reports/doc-drift.md), so the gate fails on every file that report lists: .mjs files
// whose first 3 lines do not open with a comment holding "@DOC" (hasLeadingDoc), node_modules/ and
// documents/ seeds excluded. A directory or file the rule could not read fails the gate. The modules
// are check-module-names.mjs's inventory, offline in place of ß.ModuleManager.listModules; it also
// holds the modules a doctag boot gates out by run mode or thread scope, so the gate sees more.
// Sources outside every module (DEMO.mjs, @boilerplate/) are not in that report and not checked.
//
// Usage:
//   node @boilerplate/tooling/check-doc-coverage.mjs            # this project root
//   node @boilerplate/tooling/check-doc-coverage.mjs <root>...  # multi-repository deployments
//
// Exit codes: 0 clean, 1 a violation (each printed as <file>:1), 2 the tree could not be
// inventoried, a directory or file could not be read, the rule could not be loaded, or no .mjs
// file was found (not a pass; violations found elsewhere are still printed).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inventory } from "./check-module-names.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const RULE = path.join(path.dirname(SELF), "../../@system-modules/documentation/run/checkDocCoverage.mjs");

export async function findViolations(roots) {
    const { entries, failures } = inventory(roots);
    let uncoveredFiles;
    try {
        ({ uncoveredFiles } = await import(pathToFileURL(RULE).href));
    } catch (error) {
        failures.push("could not load the rule from " + RULE + ": " + (error.code ?? error.message));
    }
    if (typeof uncoveredFiles !== "function") return { modules: entries.length, total: 0, missing: [], failures: [...failures, "no uncoveredFiles export in " + RULE] };
    let total = 0;
    const missing = [];
    for (const { root, collection, module } of entries) {
        const found = await uncoveredFiles(path.join(root, collection, module));
        total += found.total;
        missing.push(...found.missing.map((file) => path.relative(process.cwd(), file)));
        failures.push(...found.unreadable.map((entry) => "could not read " + path.relative(process.cwd(), entry)));
    }
    return { modules: entries.length, total, missing: missing.sort(), failures };
}

export function report(scan) {
    const { modules, total, missing, failures } = scan;
    const out = missing.map((file) => file + ":1 no leading @DOC comment in the first 3 lines");
    if (failures.length > 0 || total === 0) {
        const err = [...failures];
        if (failures.length === 0) err.push("no module .mjs file found");
        err.push("doc-coverage: the tree could not be vetted — this is not a pass");
        return { code: 2, out, err };
    }
    if (missing.length === 0) return { code: 0, out: ["doc-coverage OK (" + total + " .mjs files in " + modules + " modules)"], err: [] };
    out.push("doc-coverage FAILED (" + missing.length + " of " + total + " .mjs files)");
    out.push("  every .mjs file opens with a one-line // @DOC <what this file does> comment (after a shebang, if any)");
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
    const { code, out, err } = report(await findViolations(args.length > 0 ? args : [process.cwd()]));
    for (const line of err) process.stderr.write(line + "\n");
    for (const line of out) process.stdout.write(line + "\n");
    process.exit(code);
}
