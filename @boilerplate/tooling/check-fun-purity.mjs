#!/usr/bin/env node
// @DOC Boot-free check that every fun/ file is synchronous, keeps no file-level state and imports no filesystem, process, network or database module.
//
// The contract is in @boilerplate-loaders/documentation.md (Directory Contracts) and fun/module.md: one sync function
// per file, no I/O, no state. The loader (@boilerplate-loaders/fun/module.mjs) only error-logs an async default or a
// non-sync named export and leaves it unregistered, so the helper is missing at the call site and nothing fails.
//
// The files: every .mjs file directly in a module's fun/ or fun@<suffix>/ directory, as the loader reads them (not
// recursive), every suffix included, whatever the thread or mode of this host. The modules are check-module-names.mjs's
// inventory, so the loader module that is itself named `fun` (@boilerplate-loaders/fun) is a module, not a fun/ dir.
//
// Refused: an async or generator default or named export, also through `export default X`, `export { X as default }`
// or `const X = Y` naming a top-level function or const, alias chains followed to the definition; a named export whose
// value is a literal, template, object or array (the loader logs "<name> is not a sync function definition"); and a static import, `export … from` or
// literal import() of a module in IO_MODULES, with or without `node:` and with any subpath. eslint.config.mjs applies the
// same list to the same files as `no-restricted-imports`, so lint.sh reports it too; this check needs no npm package.
// Also refused: a write to a file-level binding from inside a function; file-state-writes.mjs names every write form
// it detects and every one that escapes it. A read-only lookup (a Set, Map or object built at the top level and only
// read) passes. A speed-only cache passes only through an ALLOW memo entry.
// Not followed: what a relative import does, a computed import(), createRequire, and those escaping state writes.
//
// Usage:
//   node @boilerplate/tooling/check-fun-purity.mjs            # this project root
//   node @boilerplate/tooling/check-fun-purity.mjs <root>...  # every ß.REPOSITORIES entry
//
// Exit codes: 0 clean, 1 a violation (each printed as <file>:<line> <reason>) or a stale ALLOW entry, 2 the tree could
// not be vetted (an uninventoried root, an unreadable directory, an unparsable file, or no fun/ file found).

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { inventory } from "./check-module-names.mjs";
import { importSpecifiers, loadParser } from "./import-specifiers.mjs";
import { stateWrites } from "./file-state-writes.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const FUN_DIR = /^fun(@.+)?$/;

// Filesystem, processes, network, database. Built-ins are listed bare; `node:` and subpaths are matched by ioModule().
// inspector opens a debugger listener (network); sqlite is Node's built-in database. The global fetch is no import.
export const IO_MODULES = [
    "fs",
    "child_process",
    "cluster",
    "worker_threads",
    "net",
    "http",
    "https",
    "http2",
    "dgram",
    "dns",
    "tls",
    "inspector",
    "sqlite",
    "ws",
    "zeromq",
    "socket.io-client",
    "mongodb",
];

// The fun/ files as ESLint globs, relative to the project root (lint.sh runs there): a collection, a module, its wiring dir.
export const FUN_FILES = ["*-{general,loaders,modules}/*/fun{,@*}/*.mjs"];

// "<collection>/<module>/<fun dir>/<file>" -> why it stays in fun/: `modules`, the IO_MODULES entries it may import
// (with `reason`), and/or `memo`, the file-level bindings it may write ({ bindings, reason }).
// A memo entry passes review under ONE criterion: deleting the cache changes speed only, never the result (the same
// inputs give the same answer, cache or no cache). A ledger, a counter, a registry, or anything another call reads back
// as data fails it and belongs in store/ (@boilerplate-loaders/store/module.md).
export const ALLOW = new Map([
    [
        "@database-modules/document-id/fun/deriveServerId.mjs",
        {
            modules: ["fs"],
            reason: "generate-once node ID under a file lock in ß.CFG/db-ipconfig.json; database/collection/id.mjs reads it synchronously at import, and the config boot phase relies on this writer's read-back (document-id/module.md)",
            memo: {
                bindings: ["defaultCached"],
                reason: "the local node ID is generate-once: without the cache the next call reads the same ID back from ß.config or ß.CFG/db-ipconfig.json under the lock",
            },
        },
    ],
    [
        "@fastify-modules/fastify/fun/clientIp.mjs",
        {
            memo: {
                bindings: ["cache"],
                reason: "the compiled trust predicate is keyed by the trustProxy value's identity; compiling the same value again gives the same predicate",
            },
        },
    ],
    [
        "@system-modules/devpanel-reporter/fun/fingerprint.mjs",
        {
            memo: {
                bindings: ["cached"],
                reason: "the thread-name pattern is keyed by the sorted name list; a recompiled pattern is an equal RegExp, and its callers use only match() and replace(), which reset lastIndex",
            },
        },
    ],
]);

// Why an ALLOW entry is malformed, or null. Pure, so a selftest can reach its refusals with entries ALLOW does not hold.
export function allowEntryProblem(entry) {
    if (entry === null || typeof entry !== "object") return "is not an object";
    const modules = Array.isArray(entry.modules) && entry.modules.length > 0;
    if (!modules && entry.memo === undefined) return "names neither modules nor memo";
    if (modules && (typeof entry.reason !== "string" || entry.reason.trim() === "")) return "allows modules without a reason";
    if (entry.memo === undefined) return null;
    if (!Array.isArray(entry.memo?.bindings) || entry.memo.bindings.length === 0) return "has a memo without bindings";
    if (typeof entry.memo.reason !== "string" || entry.memo.reason.trim() === "") return "has a memo without a reason";
    return null;
}

// One file's ALLOW entry against what checkSource found in it: malformed or stale, one string each.
export function allowProblems(key, entry, found) {
    const problem = allowEntryProblem(entry);
    if (problem !== null) return [key + " " + problem];
    const out = [];
    const modules = entry.modules ?? [];
    if (modules.length > 0 && !found.some((item) => modules.includes(item.module))) out.push(key + " imports none of " + modules.join(", "));
    for (const binding of entry.memo?.bindings ?? []) if (!found.some((item) => item.binding === binding)) out.push(key + " writes no memo binding " + binding);
    return out;
}

// Whether a well-formed ALLOW entry covers one refusal of checkSource.
function covers(entry, item) {
    if (entry === undefined || allowEntryProblem(entry) !== null) return false;
    if (item.module !== undefined) return (entry.modules ?? []).includes(item.module);
    return item.binding !== undefined && (entry.memo?.bindings ?? []).includes(item.binding);
}

// The IO_MODULES entry a specifier names, or null.
export function ioModule(specifier) {
    const bare = specifier.replace(/^node:/, "");
    return IO_MODULES.find((name) => bare === name || bare.startsWith(name + "/")) ?? null;
}

// The no-restricted-imports regex for IO_MODULES minus `except`.
export function ioImportRegex(except = []) {
    const names = IO_MODULES.filter((name) => !except.includes(name)).map((name) => name.replace(/[.]/g, "\\."));
    return "^(node:)?(" + names.join("|") + ")(/.*)?$";
}

const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);
const unsync = (node) => (FUNCTIONS.has(node?.type) && (node.async || node.generator) ? (node.async ? "async" : "a generator") : null);
// Values that are never a function. Anything else that is not a function node (a call, an import) cannot be judged here.
const PLAIN_VALUES = new Set(["Literal", "TemplateLiteral", "ObjectExpression", "ArrayExpression"]);

// The top-level function declaration or const initializer a name binds, or null.
function bound(ast, name) {
    for (const node of ast.body) {
        const declaration = node.type === "ExportNamedDeclaration" ? node.declaration : node;
        if (declaration?.type === "FunctionDeclaration" && declaration.id?.name === name) return declaration;
        if (declaration?.type !== "VariableDeclaration") continue;
        for (const item of declaration.declarations) if (item.id.type === "Identifier" && item.id.name === name) return item.init;
    }
    return null;
}

// The value behind an alias chain (`const b = a; export default b;`); a cycle or an unbound name ends it.
function resolve(ast, node) {
    const seen = new Set();
    while (node?.type === "Identifier" && !seen.has(node.name)) {
        seen.add(node.name);
        node = bound(ast, node.name);
    }
    return node;
}

// Every refusal in one fun/ file: [{ line, reason, module? | binding? }].
export function checkSource(parser, source) {
    const ast = parser.parse(source, { ecmaVersion: "latest", sourceType: "module", locations: true, allowHashBang: true });
    const found = [];
    const refuse = (node, line, what) => {
        const value = resolve(ast, node);
        const kind = unsync(value);
        if (kind !== null) found.push({ line, reason: what + " is " + kind + "; the fun loader rejects it, use run/" });
        else if (what !== "the default export" && PLAIN_VALUES.has(value?.type))
            found.push({ line, reason: what + " is not a function; the fun loader rejects it, keep the constant file-local or move it to include/" });
    };
    for (const node of ast.body) {
        const line = node.loc.start.line;
        if (node.type === "ExportDefaultDeclaration") refuse(node.declaration, line, "the default export");
        if (node.type !== "ExportNamedDeclaration") continue;
        const declaration = node.declaration;
        if (declaration?.type === "FunctionDeclaration") refuse(declaration, line, "the export " + declaration.id.name);
        if (declaration?.type === "VariableDeclaration") for (const item of declaration.declarations) refuse(item.init, item.loc.start.line, "the export " + item.id.name);
        if (node.source) continue;
        for (const specifier of node.specifiers) {
            const name = specifier.exported.name ?? specifier.exported.value;
            refuse(specifier.local, line, name === "default" ? "the default export" : "the export " + name);
        }
    }
    for (const { specifier, line } of importSpecifiers(parser, source)) {
        const module = ioModule(specifier);
        if (module !== null) found.push({ line, module, reason: "imports " + specifier + "; fun/ does no I/O, use run/ or store/" });
    }
    for (const { line, binding, how } of stateWrites(ast)) {
        const reason = how + " the file-level binding " + binding + " inside a function; fun/ keeps no state, use store/ (a speed-only cache: an ALLOW memo entry)";
        found.push({ line, binding, reason });
    }
    return found.sort((a, b) => a.line - b.line);
}

function funFiles(moduleDir, failures) {
    const files = [];
    let names;
    try {
        names = fs.readdirSync(moduleDir).sort();
    } catch (error) {
        failures.push("could not read " + moduleDir + ": " + (error.code ?? error.message));
        return files;
    }
    for (const name of names.filter((entry) => FUN_DIR.test(entry))) {
        const dir = path.join(moduleDir, name);
        try {
            if (!fs.statSync(dir).isDirectory()) continue;
            for (const file of fs.readdirSync(dir).sort()) if (file.endsWith(".mjs") && fs.statSync(path.join(dir, file)).isFile()) files.push(path.join(dir, file));
        } catch (error) {
            failures.push("could not read " + dir + ": " + (error.code ?? error.message));
        }
    }
    return files;
}

// `allow` is ALLOW unless a caller (a selftest) passes another map.
export function findViolations(parser, roots, allow = ALLOW) {
    const { entries, failures } = inventory(roots);
    const violations = [];
    const stale = [];
    const seen = new Set();
    let total = 0;
    for (const { root, collection, module } of entries) {
        for (const file of funFiles(path.join(root, collection, module), failures)) {
            total++;
            const key = path.relative(root, file).split(path.sep).join("/");
            const rel = path.relative(process.cwd(), file).split(path.sep).join("/");
            const entry = allow.get(key);
            let found;
            try {
                found = checkSource(parser, fs.readFileSync(file, "utf8"));
            } catch (error) {
                failures.push("could not parse " + rel + ": " + error.message);
                continue;
            }
            if (allow.has(key)) {
                seen.add(key);
                stale.push(...allowProblems(key, entry, found));
            }
            for (const item of found) if (!covers(entry, item)) violations.push({ rel, ...item });
        }
    }
    for (const key of allow.keys()) if (!seen.has(key) && entries.some((entry) => key.startsWith(entry.collection + "/" + entry.module + "/"))) stale.push(key + " is gone");
    return { modules: entries.length, total, violations, stale, failures, allowSize: allow.size };
}

export function report(scan) {
    const { modules, total, violations, stale, failures, allowSize = ALLOW.size } = scan;
    const out = violations.map((v) => v.rel + ":" + v.line + " " + v.reason);
    out.push(...stale.map((entry) => "stale or malformed ALLOW entry: " + entry));
    if (failures.length > 0 || total === 0) {
        const err = [...failures];
        if (failures.length === 0) err.push("no fun/ file found");
        err.push("fun-purity: the tree could not be vetted — this is not a pass");
        return { code: 2, out, err };
    }
    const counts = total + " fun files in " + modules + " modules, " + allowSize + " allow-listed";
    if (out.length === 0) return { code: 0, out: ["fun-purity OK (" + counts + ")"], err: [] };
    out.push("fun-purity FAILED (" + violations.length + " violation(s), " + stale.length + " stale entr(ies), " + counts + ")");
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
    const parser = loadParser();
    if (parser === null) {
        const child = spawnSync(process.execPath, ["--expose-internals", ...process.execArgv, ...process.argv.slice(1)], { stdio: "inherit" });
        process.exit(child.status ?? 2);
    }
    const args = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
    const { code, out, err } = report(findViolations(parser, args.length > 0 ? args : [process.cwd()]));
    for (const line of err) process.stderr.write(line + "\n");
    for (const line of out) process.stdout.write(line + "\n");
    process.exit(code);
}
