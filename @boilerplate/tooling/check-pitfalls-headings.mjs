#!/usr/bin/env node
// @DOC Boot-free check that every module.md heading naming pitfalls is exactly "## Pitfalls", so one grep harvests every module's sharp edges.
//
// The convention is in @boilerplate/documentation.md (Creating Modules, module.md content
// contract): the repository is grepped for "## Pitfalls", so "## Pitfalls and limits",
// "## Pitfall", "### Pitfalls" or "## pitfalls" hide a module's landmines from that grep, or
// mix them up with a subsection. Any heading whose text starts with "pitfall" (any level, any
// case) must be the exact line "## Pitfalls"; headings inside fenced code blocks are examples
// and are skipped.
//
// The files are every module.md under the project root, not check-module-names.mjs's inventory:
// the grep is repository-wide, and module templates (@boilerplate/install/default-modules/…)
// are copied into applications without being loaded here. Directory symlinks are followed, so
// an application checkout with linked framework collections is covered; dot entries,
// node_modules and the top-level instance state (runtime, datastore, config, secrets, var) are not.
//
// Usage:
//   node @boilerplate/tooling/check-pitfalls-headings.mjs           # this project root
//
// Exit codes: 0 clean, 1 a violation (each printed as <path>/module.md:<line>), 2 the tree could
// not be walked, a module.md could not be read, or none was found (not a pass).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
export const HEADING = "## Pitfalls";
const SKIP_ANYWHERE = new Set(["node_modules"]);
const SKIP_AT_ROOT = new Set(["runtime", "datastore", "config", "secrets", "var"]);

// 1-based line numbers of the pitfalls headings in text that are not exactly HEADING.
// Fences follow CommonMark: a closing fence is the opening character, at least as long, and
// nothing but whitespace after it; a "```js" line inside a block is content and closes nothing.
export function pitfallsProblems(text) {
    const problems = [];
    let fence = null;
    text.split("\n").forEach((raw, index) => {
        const line = raw.replace(/\r$/, "");
        const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        if (fence !== null) {
            if (marker !== null && marker[1][0] === fence[0] && marker[1].length >= fence.length && marker[2].trim() === "") fence = null;
            return;
        }
        if (marker !== null && !(marker[1][0] === "`" && marker[2].includes("`"))) {
            fence = marker[1];
            return;
        }
        if (/^ {0,3}#{1,6}[ \t]*pitfall/i.test(line) && line !== HEADING) problems.push({ line: index + 1, text: line });
    });
    return problems;
}

// Project-relative paths of every module.md, sorted; a directory reached twice (a symlink loop or
// a second link to it) is walked once.
export function findModuleMds(root, failures) {
    const found = [];
    const seen = new Set();
    const walk = (rel) => {
        const dir = path.join(root, rel);
        let names;
        try {
            const real = fs.realpathSync(dir);
            if (seen.has(real)) return;
            seen.add(real);
            names = fs.readdirSync(dir);
        } catch (error) {
            failures.push("could not read directory " + (rel || ".") + ": " + (error.code ?? error.message));
            return;
        }
        for (const name of names.sort()) {
            if (name.startsWith(".") || SKIP_ANYWHERE.has(name) || (rel === "" && SKIP_AT_ROOT.has(name))) continue;
            const child = rel === "" ? name : rel + "/" + name;
            let stats;
            try {
                stats = fs.statSync(path.join(root, child));
            } catch {
                continue; // a dangling symlink holds no module.md
            }
            if (stats.isDirectory()) walk(child);
            else if (name === "module.md" && stats.isFile()) found.push(child);
        }
    };
    walk("");
    return found;
}

export function findViolations(root) {
    const failures = [];
    const files = findModuleMds(root, failures);
    const violations = [];
    for (const rel of files) {
        let text;
        try {
            text = fs.readFileSync(path.join(root, rel), "utf8");
        } catch (error) {
            failures.push("could not read " + rel + ": " + (error.code ?? error.message));
            continue;
        }
        for (const problem of pitfallsProblems(text)) violations.push({ rel, ...problem });
    }
    return { files: files.length, violations, failures };
}

export function report(scan) {
    const { files, violations, failures } = scan;
    if (failures.length > 0 || files === 0) {
        const err = [...failures];
        if (files === 0) err.push("no module.md found under the project root");
        err.push("pitfalls-headings: the tree could not be vetted — this is not a pass");
        return { code: 2, out: [], err };
    }
    if (violations.length === 0) return { code: 0, out: ["pitfalls-headings OK (" + files + " module.md files)"], err: [] };
    const out = violations.map((v) => v.rel + ":" + v.line + " " + JSON.stringify(v.text));
    out.push("pitfalls-headings FAILED (" + violations.length + " violation(s))");
    out.push("  a module.md names its sharp edges under the exact heading \"" + HEADING + "\"; the repository is grepped for it");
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
    const { code, out, err } = report(findViolations(process.cwd()));
    for (const line of err) process.stderr.write(line + "\n");
    for (const line of out) process.stdout.write(line + "\n");
    process.exit(code);
}
