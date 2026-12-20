#!/usr/bin/env node
// @DOC Boot-free check that every module entrypoint (module.mjs, module@<suffix>.mjs) stays within 250 lines; a longer one is split by responsibility into include/.
//
// The rule is in @boilerplate/documentation.md (§ Includes, the enforcement table): a module.mjs is
// read as a whole, so an oversized one moves a responsibility into the module's include/.
//
// An entrypoint is what @boilerplate/core/module-manager.mjs loadModule imports: a file directly in a
// module directory named module.mjs or module@<suffix>.mjs, one suffix (a thread, a role, dev or prod),
// every suffix included whatever the thread or mode of this host. A file whose name merely starts with
// "module" (module-name-check.mjs, module-manager.mjs) is not one, nor is a module.mjs nested deeper.
// Symlinks are resolved as the loader resolves them. The modules are check-module-names.mjs's inventory.
//
// Lines are counted as `wc -l` does when the file ends with a newline, and the last line counts when it
// does not. The count is of the file as written: the limit is meant for Prettier-formatted source
// (printWidth 180), so a hand-written file needs margin. There is no allow-list.
//
// Usage:
//   node @boilerplate/tooling/check-module-entrypoint-lines.mjs            # this project root
//   node @boilerplate/tooling/check-module-entrypoint-lines.mjs <root>...  # every ß.REPOSITORIES entry
//
// Exit codes: 0 clean, 1 a violation (each printed as <file>:<first line over the limit>), 2 the tree
// could not be vetted (an uninventoried root, an unreadable module or file, or no entrypoint found).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inventory } from "./check-module-names.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
export const LIMIT = 250;
export const ENTRYPOINT = /^module(?:@[^@./]+)?\.mjs$/;

export function countLines(source) {
    if (source === "") return 0;
    const lines = source.split("\n").length;
    return source.endsWith("\n") ? lines - 1 : lines;
}

function isFile(dir, entry) {
    if (entry.isFile()) return true;
    if (!entry.isSymbolicLink()) return false;
    try {
        return fs.statSync(path.join(dir, entry.name)).isFile();
    } catch {
        return false; // a dangling symlink loads nothing
    }
}

export function findViolations(roots, bare) {
    const { entries, failures } = inventory(roots);
    const violations = [];
    let entrypoints = 0;
    for (const { root, collection, module } of entries) {
        const dir = path.join(root, collection, module);
        let children;
        try {
            children = fs.readdirSync(dir, { withFileTypes: true });
        } catch (error) {
            failures.push("could not read " + dir + ": " + (error.code ?? error.message));
            continue;
        }
        for (const child of children) {
            if (!ENTRYPOINT.test(child.name) || !isFile(dir, child)) continue;
            const file = path.join(dir, child.name);
            let lines;
            try {
                lines = countLines(fs.readFileSync(file, "utf8"));
            } catch (error) {
                failures.push("could not read " + file + ": " + (error.code ?? error.message));
                continue;
            }
            entrypoints += 1;
            if (lines > LIMIT) violations.push({ file: bare ? path.relative(root, file) : file, lines });
        }
    }
    violations.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
    return { modules: entries.length, entrypoints, violations, failures };
}

export function report(scan) {
    const { modules, entrypoints, violations, failures } = scan;
    const out = violations.map(({ file, lines }) => file + ":" + (LIMIT + 1) + " module entrypoint has " + lines + " lines, over the " + LIMIT + "-line limit");
    if (failures.length > 0 || entrypoints === 0) {
        const err = [...failures];
        if (entrypoints === 0) err.push("no module entrypoint found");
        err.push("module-entrypoint-lines: the tree could not be vetted — this is not a pass");
        return { code: 2, out, err };
    }
    if (violations.length === 0) return { code: 0, out: ["module-entrypoint-lines OK (" + entrypoints + " entrypoints in " + modules + " modules, limit " + LIMIT + ")"], err: [] };
    out.push("module-entrypoint-lines FAILED (" + violations.length + " entrypoint" + (violations.length === 1 ? "" : "s") + ")");
    out.push("  split the entrypoint by responsibility into the module's include/ (@boilerplate/documentation.md § Includes)");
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
