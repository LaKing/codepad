#!/usr/bin/env node
// @DOC Boot-free check that every selftest file exports exactly one async default, the test body the selftest loader registers.
//
// The contract is in @boilerplate-loaders/selftest/module.md: a test file is `export default async function`.
// The loader (@boilerplate-loaders/selftest/include/load.mjs) only error-logs and skips a non-function default, and
// registers a sync one, so a broken file drops out of the suite or loses the async shape without failing it.
//
// The files: every .mjs file under a module's selftest/ or selftest@<suffix>/ directory, recursively (node_modules
// skipped), every suffix included (a thread, a role, dev or prod), whatever the thread or mode of this host. The
// modules are check-module-names.mjs's inventory. The loader registers only the files directly in the directory;
// a nested helper (selftest@worker/include/) is not a test, so one without an async default is listed in ALLOW
// with its reason. An entry is refused as stale once its file complies or is gone from an inventoried module.
//
// Accepted defaults: `export default async function`, `export default async () => …`, and an `export default X`
// or `export { X as default }` naming a top-level `async function X` (exported or not) or `const X = async …`.
// Refused: a generator (awaiting its call returns an iterator, the body never runs), and a binding that is
// assigned or updated anywhere in the file (the export is live, so the loader would read the new value).
// Named exports are not restricted: the loader reads system and destructive, the fixture-lifecycle policy
// reads fixtureLifecycle, and a test may export its own helpers for an isolated child run.
//
// Usage:
//   node @boilerplate/tooling/check-selftest-exports.mjs            # this project root
//   node @boilerplate/tooling/check-selftest-exports.mjs <root>...  # every ß.REPOSITORIES entry
//
// Exit codes: 0 clean, 1 a violation (each printed as <file>:<line>) or a stale ALLOW entry, 2 the tree could
// not be vetted (an uninventoried root, an unreadable directory, an unparsable file, or no selftest file found).

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { inventory } from "./check-module-names.mjs";
import { loadParser } from "./import-specifiers.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const SELFTEST_DIR = /^selftest(@.+)?$/;

// "<collection>/<module>/<path in the module>" -> why the file has no async default.
const ALLOW = new Map([
    [
        "@system-modules/mcp-server/selftest@worker/include/sessionOwnerHarness.mjs",
        "helper, not a test: screen-mcp-session-owner runs it as a child process; it exports runSessionOwnerHarness",
    ],
    ["@ai-modules/assistant/selftest@worker/include/seededSelection.mjs", "helper, not a test: seeded-personality and its -live half import assertSelection from it"],
    [
        "@system-modules/mcp-principal/selftest@mcp/include/remoteOauthSession.mjs",
        "helper, not a test: the remote-oauth-* route selftests build their fixture accounts and OAuth-shaped sessions with it",
    ],
    [
        "@fastify-modules/channelio/selftest@servers/include/generationFixture.mjs",
        "helper, not a test: the handler-generations-* selftests build their isolated registry and fixture trees with it",
    ],
    [
        "@vuetiform-modules/sheetjs/selftest@worker/include/languageExport.mjs",
        "helper, not a test: the export-language selftests import its fixture row, expected cells and file reader",
    ],
    [
        "@database-modules/database-view/selftest@admin/include/contextualHarness.mjs",
        "helper, not a test: export-language@dev and contextual-query-export@dev mount the ContextualAll channel with it",
    ],
    ["@vue-modules/vite-hmr/selftest@worker/include/session-drive.mjs", "helper, not a test: session-lifecycle and session-ttl import its session start, probe and teardown steps"],
    ["@vue-modules/vite-hmr/selftest@worker/include/trees.mjs", "helper, not a test: the source-generation selftests import its tree writer and hasher"],
]);

const isAsyncFunction = (node) =>
    (node?.type === "FunctionDeclaration" || node?.type === "FunctionExpression" || node?.type === "ArrowFunctionExpression") && node.async === true && node.generator !== true;

// Identifiers a destructuring or plain assignment target writes. Also selftest-discovery.mjs's reading of a declaration.
export function targetNames(node, out) {
    if (node?.type === "Identifier") out.push(node.name);
    else if (node?.type === "ArrayPattern") for (const element of node.elements) targetNames(element, out);
    else if (node?.type === "ObjectPattern") for (const property of node.properties) targetNames(property.type === "RestElement" ? property : property.value, out);
    else if (node?.type === "RestElement") targetNames(node.argument, out);
    else if (node?.type === "AssignmentPattern") targetNames(node.left, out);
    return out;
}

// Conservative: a write to the name in any scope counts, shadowing is not resolved.
export function isReassigned(parser, ast, name) {
    let found = false;
    parser.walk.full(ast, (node) => {
        if (node.type === "AssignmentExpression" && targetNames(node.left, []).includes(name)) found = true;
        if (node.type === "UpdateExpression" && node.argument.type === "Identifier" && node.argument.name === name) found = true;
        const loop = node.type === "ForInStatement" || node.type === "ForOfStatement";
        if (loop && node.left.type !== "VariableDeclaration" && targetNames(node.left, []).includes(name)) found = true;
    });
    return found;
}

// A top-level `async function name` (exported or not) or `const name = async …`, never written after.
function bindsAsyncFunction(parser, ast, name) {
    for (const node of ast.body) {
        const declaration = node.type === "ExportNamedDeclaration" ? node.declaration : node;
        if (declaration?.type === "FunctionDeclaration" && declaration.id?.name === name) return isAsyncFunction(declaration) && !isReassigned(parser, ast, name);
        if (declaration?.type !== "VariableDeclaration") continue;
        for (const item of declaration.declarations) if (item.id.type === "Identifier" && item.id.name === name) return declaration.kind === "const" && isAsyncFunction(item.init);
    }
    return false;
}

// Returns null when the default export is an async function, else { line, reason }.
export function checkSource(parser, source) {
    const ast = parser.parse(source, { ecmaVersion: "latest", sourceType: "module", locations: true, allowHashBang: true });
    for (const node of ast.body) {
        if (node.type === "ExportDefaultDeclaration") {
            const value = node.declaration;
            const line = node.loc.start.line;
            if (value.generator === true) return { line, reason: "the default export is a generator; awaiting its call never runs the body" };
            if (isAsyncFunction(value) && (value.type !== "FunctionDeclaration" || !value.id || !isReassigned(parser, ast, value.id.name))) return null;
            if (value.type === "Identifier" && bindsAsyncFunction(parser, ast, value.name)) return null;
            const sync = (value.type === "FunctionDeclaration" || value.type === "FunctionExpression" || value.type === "ArrowFunctionExpression") && !value.async;
            return { line, reason: sync ? "the default export is a sync function" : "the default export is not an async function bound once" };
        }
        if (node.type !== "ExportNamedDeclaration") continue;
        for (const specifier of node.specifiers) {
            if ((specifier.exported.name ?? specifier.exported.value) !== "default") continue;
            if (node.source) return { line: node.loc.start.line, reason: "the default export is re-exported from " + node.source.value };
            if (bindsAsyncFunction(parser, ast, specifier.local.name)) return null;
            return { line: node.loc.start.line, reason: "the default export is not an async function bound once" };
        }
    }
    return { line: 1, reason: "no default export" };
}

function walk(dir, files, failures) {
    let names;
    try {
        names = fs.readdirSync(dir).sort();
    } catch (error) {
        failures.push("could not read " + dir + ": " + (error.code ?? error.message));
        return;
    }
    for (const name of names) {
        if (name === "node_modules") continue;
        const full = path.join(dir, name);
        try {
            const stats = fs.statSync(full);
            if (stats.isDirectory()) walk(full, files, failures);
            else if (stats.isFile() && name.endsWith(".mjs")) files.push(full);
        } catch (error) {
            failures.push("could not read " + full + ": " + (error.code ?? error.message));
        }
    }
}

// Also check-selftest-global-swap.mjs's file walk, so both gates read the same selftest files.
export function selftestFiles(moduleDir, failures) {
    const files = [];
    let names;
    try {
        names = fs.readdirSync(moduleDir).sort();
    } catch (error) {
        failures.push("could not read " + moduleDir + ": " + (error.code ?? error.message));
        return files;
    }
    for (const name of names.filter((entry) => SELFTEST_DIR.test(entry))) {
        const dir = path.join(moduleDir, name);
        try {
            if (fs.statSync(dir).isDirectory()) walk(dir, files, failures);
        } catch (error) {
            failures.push("could not read " + dir + ": " + (error.code ?? error.message));
        }
    }
    return files;
}

export function findViolations(parser, roots) {
    const { entries, failures } = inventory(roots);
    const violations = [];
    const allowed = new Set();
    const modules = new Set();
    let total = 0;
    for (const { root, collection, module } of entries) {
        const moduleDir = path.join(root, collection, module);
        modules.add(collection + "/" + module);
        for (const file of selftestFiles(moduleDir, failures)) {
            total++;
            const rel = path.relative(process.cwd(), file).split(path.sep).join("/");
            const key = collection + "/" + module + "/" + path.relative(moduleDir, file).split(path.sep).join("/");
            try {
                const found = checkSource(parser, fs.readFileSync(file, "utf8"));
                if (found !== null && ALLOW.has(key)) allowed.add(key);
                else if (found !== null) violations.push({ rel, ...found });
            } catch (error) {
                failures.push("could not parse " + rel + ": " + error.message);
            }
        }
    }
    // Only for an inventoried module: another root set may not hold the file at all.
    const stale = [...ALLOW.keys()].filter((key) => !allowed.has(key) && modules.has(key.split("/").slice(0, 2).join("/")));
    return { modules: entries.length, total, violations, allowed: allowed.size, stale, failures };
}

export function report(scan) {
    const { modules, total, violations, allowed, stale, failures } = scan;
    const out = violations.map((v) => v.rel + ":" + v.line + " " + v.reason);
    for (const key of stale) out.push("stale ALLOW entry (the file complies or is gone; remove it from " + path.basename(SELF) + "): " + key);
    if (failures.length > 0 || total === 0) {
        const err = [...failures];
        if (failures.length === 0) err.push("no selftest file found");
        err.push("selftest-exports: the tree could not be vetted — this is not a pass");
        return { code: 2, out, err };
    }
    const counts = total + " selftest files in " + modules + " modules, " + allowed + " allow-listed helper(s)";
    if (out.length === 0) return { code: 0, out: ["selftest-exports OK (" + counts + ")"], err: [] };
    out.push("selftest-exports FAILED (" + violations.length + " of " + total + " selftest files, " + stale.length + " stale ALLOW entr(ies))");
    out.push("  a selftest file exports exactly one async default: export default async function () { … }; a nested helper needs an ALLOW reason");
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
