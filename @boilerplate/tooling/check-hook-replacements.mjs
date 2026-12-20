#!/usr/bin/env node
// @DOC Boot-free check that no hook handler would replace another: two handler files of one name claiming one explicit index.
//
// @boilerplate-loaders/hooks/module.mjs registers each file of a module's hooks/ or hooks@<suffix>/
// directory on the hook named by the file name up to the first "." or "@". An indexless handler is
// appended to a free slot and replaces nothing, so any number of modules may contribute indexless
// handlers to one hook (navigation.*). A handler with an explicit index (`export const index = N`)
// takes slot N; a second handler at a taken slot stops the boot (exit 34). The loader used to exempt a
// file of the same name and silently replace the earlier handler; the boot now refuses that too, and
// this check answers it before a boot. Handlers whose hook and file name are equal therefore clash
// exactly when their indexes are equal; different file names at one index are not reported here,
// since the boot has always refused them.
//
// Decisions:
// - The index is read from the AST, never by importing the handler. A number literal (or its
//   negation) pins a slot; another literal is no number, so the loader appends it. Any other index
//   (a function or class, an identifier, a destructured or let/var binding, a re-export, an export
//   specifier) is COMPUTED: it cannot be shown distinct, so when a
//   same-name file also pins or computes an index the computed one is reported, not assumed safe.
// - Thread and mode suffixes are not evaluated, as in check-hook-declarations.mjs: which threads load
//   a directory depends on the deployment's thread groups, and a pair kept apart only by a suffix is
//   one suffix edit away from a silent replacement.
// - An indexless handler can still land on a slot that a later same-name file pins (the auto slot is
//   the sequence length at load time); that depends on load order and only the boot sees it.
//
// Files are taken as the loader reads them: regular files only (a symlinked file is not loaded).
// Modules are check-module-names.mjs's inventory, so a duplicate module name hides nothing here.
//
// Usage:
//   node @boilerplate/tooling/check-hook-replacements.mjs            # this project root
//   node @boilerplate/tooling/check-hook-replacements.mjs <root>...  # multi-repository deployments
//
// Exit codes: 0 clean, 1 a violation (one file:line per handler, at its index export), 2 the tree
// could not be vetted (uninventoriable tree, unreadable directory, unparsable handler, no module).

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { inventory } from "./check-module-names.mjs";
import { isDirectory } from "./check-loader-selftest-dirs.mjs";
import { loadParser } from "./import-specifiers.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const HOOK_DIR = /^hooks(?:@|$)/;
export const COMPUTED = "computed";

function numberLiteral(node) {
    if (node?.type === "Literal") return typeof node.value === "number" ? node.value : null;
    if (node?.type === "UnaryExpression" && node.operator === "-" && node.argument.type === "Literal" && typeof node.argument.value === "number") return -node.argument.value;
    return COMPUTED;
}

// Whether a binding pattern declares `index`; a default value (AssignmentPattern.right) and a property key bind nothing.
function bindsIndex(pattern) {
    if (pattern?.type === "Identifier") return pattern.name === "index";
    if (!pattern) return false;
    return [pattern.left, pattern.argument, pattern.value, ...(pattern.properties ?? []), ...(pattern.elements ?? [])].some(bindsIndex);
}

// The module's `index` export as the loader sees it: a number, COMPUTED, or null for none. Only a
// plain `const index = <number>` pins a slot: a destructured binding takes its value at run time, and
// a `let`/`var` export is live, so a later assignment in the file would change it.
export function indexExport(ast) {
    for (const statement of ast.body) {
        const line = statement.loc.start.line;
        if (statement.type === "ExportAllDeclaration" && (statement.exported === null || statement.exported?.name === "index")) return { index: COMPUTED, line };
        if (statement.type !== "ExportNamedDeclaration") continue;
        const declaration = statement.declaration;
        if (/^(Function|Class)Declaration$/.test(declaration?.type ?? "") && declaration.id.name === "index") return { index: COMPUTED, line };
        if (declaration?.type === "VariableDeclaration") {
            const found = declaration.declarations.find((d) => bindsIndex(d.id));
            const pinned = found?.id.type === "Identifier" && declaration.kind === "const";
            if (found) return { index: pinned ? numberLiteral(found.init) : COMPUTED, line: found.loc.start.line };
        }
        if (statement.specifiers.some((s) => (s.exported.name ?? s.exported.value) === "index")) return { index: COMPUTED, line };
    }
    return { index: null, line: 1 };
}

export function scanHandlers(parser, roots) {
    const { entries, failures } = inventory(roots);
    const handlers = [];
    for (const { root, collection, module } of entries) {
        const dir = path.join(root, collection, module);
        try {
            for (const sub of fs.readdirSync(dir, { withFileTypes: true })) {
                if (!HOOK_DIR.test(sub.name) || !isDirectory(dir, sub)) continue;
                for (const entry of fs.readdirSync(path.join(dir, sub.name), { withFileTypes: true })) {
                    if (!entry.isFile()) continue;
                    const file = path.join(dir, sub.name, entry.name);
                    const rel = path.relative(process.cwd(), file).split(path.sep).join("/");
                    try {
                        const ast = parser.parse(fs.readFileSync(file, "utf8"), { ecmaVersion: "latest", sourceType: "module", locations: true, allowHashBang: true });
                        handlers.push({ rel, file: entry.name, hook: entry.name.split(/[@.]/)[0], ...indexExport(ast) });
                    } catch (error) {
                        failures.push("could not parse " + rel + ": " + error.message);
                    }
                }
            }
        } catch (error) {
            failures.push("could not read " + dir + ": " + (error.code ?? error.message));
        }
    }
    return { modules: entries.length, handlers, failures };
}

// Groups by hook name and index; within a slot, two files of one name are the silent replacement.
export function findReplacements(handlers) {
    const slots = new Map();
    for (const h of handlers.filter((h) => h.index !== null)) {
        const key = h.hook + " #" + h.index + " " + h.file;
        if (!slots.has(key)) slots.set(key, []);
        slots.get(key).push(h);
    }
    const violations = [];
    for (const group of slots.values()) {
        const computed = group[0].index === COMPUTED;
        // A lone computed index still clashes with any same-name file that has an index of its own.
        const others = computed ? handlers.filter((h) => h.file === group[0].file && h.index !== null) : group;
        if (others.length < 2) continue;
        for (const h of group) {
            const rest = others.filter((o) => o !== h).map((o) => o.rel + ":" + o.line);
            const what = computed ? "index is computed at load, so it cannot be shown to differ from " : "same file name and index as ";
            violations.push(h.rel + ":" + h.line + " hook " + h.hook + " #" + h.index + ": " + what + rest.join(", "));
        }
    }
    return violations.sort();
}

export function report(scan) {
    const { modules, handlers, failures } = scan;
    if (failures.length > 0 || modules === 0) {
        const err = [...failures];
        if (modules === 0) err.push("no module found under the given root(s)");
        err.push("hook-replacements: the tree could not be vetted — this is not a pass");
        return { code: 2, out: [], err };
    }
    const violations = findReplacements(handlers);
    const counts = handlers.length + " handlers, " + handlers.filter((h) => h.index !== null).length + " with an explicit index, in " + modules + " modules";
    if (violations.length === 0) return { code: 0, out: ["hook-replacements OK (" + counts + ")"], err: [] };
    const out = [...violations, "hook-replacements FAILED (" + violations.length + " handler(s); " + counts + ")"];
    out.push("  a same-name handler at a taken explicit index would replace the other one; the boot exits 34 where both load. Rename one or change its index");
    return { code: 1, out, err: [] };
}

// Same entry-point test as check-module-names.mjs: argv[1] keeps the typed path while the ESM main
// entry is a realpath, so an uplinked @boilerplate would otherwise skip the CLI body and pass silently.
const invoked = process.argv[1] ? path.resolve(process.argv[1]) : null;
if (invoked !== null && fs.existsSync(invoked) && SELF === fs.realpathSync(invoked)) {
    const parser = loadParser();
    if (parser === null) {
        const child = spawnSync(process.execPath, ["--expose-internals", ...process.execArgv, ...process.argv.slice(1)], { stdio: "inherit" });
        process.exit(child.status ?? 2);
    }
    const args = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
    const { code, out, err } = report(scanHandlers(parser, args.length > 0 ? args.map((a) => path.resolve(a)) : [process.cwd()]));
    for (const line of err) process.stderr.write(line + "\n");
    for (const line of out) process.stdout.write(line + "\n");
    process.exit(code);
}
