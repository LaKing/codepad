#!/usr/bin/env node
// @DOC Boot-free check that every module.md opens with "# <module-name> - <description>", against a shrink-only allow-list of the known deviations.
//
// The reader of that line is @system-modules/documentation/run/extractDocumentation.mjs
// (processModuleMdContent): it takes the description after " - " as the module's subtitle in
// the generated documentation, and drops the heading either way. A heading it cannot parse
// (an em dash, "Module" instead of a description, no description) silently loses the subtitle.
// This check is stricter than that reader: the heading is line 1 and names the module.
//
// <module-name> is the module's directory name, with or without its "@" suffix: both
// "# tester@dev - …" and "# socketio-demo - …" (for socketio-demo@dev) are in the tree.
// The modules are check-module-names.mjs's inventory, so this sees what the boot loads.
// A module without a module.md is a violation too: it has no first line to check.
//
// Usage:
//   node @boilerplate/tooling/check-module-md-headings.mjs           # this project root
//   node @boilerplate/tooling/check-module-md-headings.mjs --list    # print every violation in allow-list form
//
// An application's own known deviations: <gate>.allow.txt at the root (application-allow-lists.mjs).
//
// Exit codes: 0 clean, 1 a violation outside the allow-list, an entry outside the census, a
// stale entry or a count off CEILING, 2 the tree could not be inventoried.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inventory } from "./check-module-names.mjs";
import { censusDigest, readAllowList } from "./check-relative-imports.mjs";
import { applyApplicationLists, exitIfUnreadable, pathOwner, readApplicationLists } from "./application-allow-lists.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const ALLOW_FILE = path.join(path.dirname(SELF), "check-module-md-headings.allow.txt");

// The ratchet, as in check-relative-imports.mjs. CEILING: the allow-list holds exactly this many
// entries; a fix removes its entry and lowers CEILING. CENSUS: the first 12 hex digits of the
// SHA-256 of every entry as frozen on 2026-10-04, so an exception cannot be swapped for a new one
// at equal count. Neither is ever extended. Both reached zero (Modularity 15a): every heading is
// fixed, so any allow-list entry is now outside the census and fails.
export const CEILING = 0;
const CENSUS = [];

// null when the line is well-formed, else the reason.
export function headingProblem(module, line) {
    if (!line.startsWith("# ")) return "not a level-1 heading";
    const prefix = [module, module.split("@")[0]].map((name) => "# " + name).find((start) => line === start || line.startsWith(start + " "));
    if (prefix === undefined) return "does not name the module " + JSON.stringify(module);
    const rest = line.slice(prefix.length);
    if (rest === "") return "no description";
    if (!rest.startsWith(" - ")) return "the name is not followed by \" - \" (a plain hyphen between spaces)";
    if (!/^\S/.test(rest.slice(3))) return "no description after \" - \"";
    return null;
}

export function findViolations(root) {
    const { entries, failures } = inventory([root]);
    const violations = [];
    for (const { collection, module } of entries) {
        const rel = collection + "/" + module + "/module.md";
        let line;
        try {
            line = fs.readFileSync(path.join(root, rel), "utf8").split("\n")[0];
        } catch (error) {
            if (error.code !== "ENOENT") failures.push("could not read " + rel + ": " + (error.code ?? error.message));
            else violations.push({ rel, problem: "missing", line: "" });
            continue;
        }
        const problem = headingProblem(module, line);
        if (problem !== null) violations.push({ rel, problem, line });
    }
    return { modules: entries.length, violations, failures, ownerOf: pathOwner(root) };
}

// An entry is the module.md path, so it holds while the file is being edited; any first line of
// a listed file passes until the fix, which turns the entry stale and makes the list shrink.
export function report(scan, allowEntries, applications = []) {
    const { modules, violations, failures } = scan;
    const out = [];
    const err = [];
    if (failures.length > 0 || modules === 0) {
        err.push(...failures);
        if (modules === 0) err.push("no module found under the project root");
        err.push("module-md-headings: the tree could not be vetted — this is not a pass");
        return { code: 2, out, err };
    }

    const found = new Set(violations.map((v) => v.rel));
    const allowed = new Set(allowEntries);
    const rest = violations.filter((v) => !allowed.has(v.rel));
    const app = applyApplicationLists("module-md-headings", applications, rest, { keyOf: (v) => v.rel, ownerOf: scan.ownerOf });
    const unlisted = app.unlisted;
    const stale = [...allowed].filter((entry) => !found.has(entry));
    const census = new Map();
    for (const digest of CENSUS) census.set(digest, (census.get(digest) ?? 0) + 1);
    const added = allowEntries.filter((entry) => {
        const left = census.get(censusDigest(entry)) ?? 0;
        census.set(censusDigest(entry), left - 1);
        return left <= 0;
    });

    for (const v of unlisted) out.push(v.rel + ":1 " + v.problem + (v.line === "" ? "" : ": " + JSON.stringify(v.line)));
    for (const entry of added) out.push("allow-list entry outside the frozen census (the list may only shrink; fix the heading instead): " + entry);
    for (const entry of stale) out.push("stale allow-list entry (the heading is fixed or the module is gone; remove it and lower CEILING): " + entry);
    if (allowEntries.length > CEILING) out.push("allow-list grew: " + allowEntries.length + " entries over CEILING " + CEILING + " — it may only shrink; fix the heading instead");
    if (allowEntries.length < CEILING && stale.length === 0) out.push("allow-list shrank to " + allowEntries.length + ": lower CEILING in " + path.basename(SELF) + " to match");
    out.push(...app.failures);

    const failed = out.length > 0;
    out.push(...app.info);
    if (!failed) {
        out.push("module-md-headings OK (" + modules + " modules, " + violations.length + " allow-listed of CEILING " + CEILING + ")");
        return { code: 0, out, err };
    }
    out.push("module-md-headings FAILED (" + unlisted.length + " violation(s) not allow-listed, " + added.length + " entr(ies) outside the census, " + stale.length + " stale)");
    out.push("  the first line of module.md is \"# <module-name> - <one-line description>\"; the generated documentation reads its description from there");
    return { code: 1, out, err };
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
    const scan = findViolations(process.cwd());
    if (process.argv.includes("--list")) {
        for (const failure of scan.failures) process.stderr.write(failure + "\n");
        for (const v of scan.violations) process.stdout.write(v.rel + "\n");
        process.exit(scan.failures.length > 0 ? 2 : 0);
    }
    const application = readApplicationLists("module-md-headings", [process.cwd()]);
    exitIfUnreadable("module-md-headings", application.failures);
    const { code, out, err } = report(scan, readAllowList(ALLOW_FILE), application.lists);
    for (const line of err) process.stderr.write(line + "\n");
    for (const line of out) process.stdout.write(line + "\n");
    process.exit(code);
}
