#!/usr/bin/env node
// @DOC Boot-free check that a selftest does not hold a replaced globalThis.ß across an await unless it runs alone (`serial`), against a shrink-only allow-list.
//
// The rule is in @boilerplate-loaders/selftest/module.md (`serial`, Pitfalls): other modules' tests run beside a test on its thread and see a global it holds replaced while
// it awaits (D250 service-job-dates failed beside multilingual-sort's swap that way); a swap set and restored with no await between is invisible to them.
//
// Files: every .mjs under a module's selftest*/ directories (check-selftest-exports.mjs's walk over check-module-names.mjs's inventory). Only code run in the tester's own
// process is judged: what the default export (in a nested helper without one: its exports) and the other top-level statements reach through top-level names, transitively,
// minus imports and an `if` whose condition reads process.argv. Decision: most swaps live in the self-exec pattern, a test that runs its own file as a child
// (`execFileSync(node, [thisFile, "--isolated"])`, `-e "import(url).runFixture()"`) with the swap behind that `if` or in an export only the child calls; a source string
// run in a child is no code to the parser. Judging every function would flag dozens of such files for nothing.
//
// A replacement assigns globalThis.ß, global.ß, globalThis["ß"] or a bare ß; a restore assigns it back from a name set from it earlier in the same function
// (`const saved = globalThis.ß; … = saved`). Inside one function body (nested functions excluded), in source order, a replacement is a finding when an await or
// `for await` lies between it and the next restore, or when none follows (the swap outlives the function, so its caller's awaits hold it). Exempt, as the loader
// schedules them (@boilerplate-loaders/selftest/include/load.mjs, module.mjs for selftest.json): a file exporting `serial` or `destructive = true`, any file of a module with a root selftest.json. An
// in-process `delete globalThis.ß` is a finding even then: it leaves the thread without its ß, which `serial` does not protect, and it is no restore.
//
// Known false negatives: an alias (`const g = globalThis; g.ß = …`), Object.assign, Reflect.set or defineProperty on globalThis; an ß member write (`ß.config = …`); a
// test file's named export run in-process by another file, taken to serve its own child run (today save-fixture.mjs createWorld, called only from the --isolated paths of
// save-close, save-boundary and save-reload); a swap by a helper outside selftest*/ (a module's include/, tooling) called in-process; an argv `if` true in-process; a
// shadowed bare ß. A restore done by a helper (`restore()`) is not recognised, so such a file is flagged.
//
// Usage: node @boilerplate/tooling/check-selftest-global-swap.mjs [--list] [<root>...]   (default root: the working directory; --list prints flagged files as entries)
// Exit codes: 0 clean, 1 a finding outside the allow-list, an entry outside the census, a stale entry or a count off CEILING, 2 the tree could not be vetted.

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { inventory } from "./check-module-names.mjs";
import { selftestFiles } from "./check-selftest-exports.mjs";
import { loadParser } from "./import-specifiers.mjs";
import { censusDigest, readAllowList } from "./allow-list-ratchet.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const ALLOW_FILE = path.join(path.dirname(SELF), "check-selftest-global-swap.allow.txt");

// The ratchet, as in check-service-factory-imposes.mjs: the allow-list holds exactly CEILING entries; CENSUS, 12 hex of each frozen entry's SHA-256 (2026-11-26). Never extended.
export const CEILING = 1;
const CENSUS = ["2433c7cc6a18"];

const isFunction = (node) => node?.type === "FunctionDeclaration" || node?.type === "FunctionExpression" || node?.type === "ArrowFunctionExpression";
const isGlobalObject = (node) => node?.type === "Identifier" && (node.name === "globalThis" || node.name === "global");
const isGlobalB = (node) =>
    (node?.type === "Identifier" && node.name === "ß") ||
    (node?.type === "MemberExpression" && isGlobalObject(node.object) && (node.computed ? node.property.value === "ß" : node.property.name === "ß"));

function readsArgv(parser, node) {
    let found = false;
    parser.walk.full(node, (x) => {
        if (x.type === "MemberExpression" && !x.computed && x.object?.type === "Identifier" && x.object.name === "process" && x.property.name === "argv") found = true;
    });
    return found;
}

// Names the file exports, with the declarator of each `export const`.
function exportsOf(ast) {
    const names = new Map();
    for (const node of ast.body) {
        if (node.type !== "ExportNamedDeclaration") continue;
        for (const item of node.declaration?.declarations ?? []) if (item.id.type === "Identifier") names.set(item.id.name, item);
        for (const specifier of node.specifiers) names.set(specifier.exported.name ?? specifier.exported.value, null);
    }
    return names;
}

// The top-level statements and declarations that run in the tester's process (header: starting points, reached).
function inProcess(parser, ast) {
    const top = new Map();
    for (const node of ast.body) {
        const declaration = node.type === "ExportNamedDeclaration" || node.type === "ExportDefaultDeclaration" ? node.declaration : node;
        if (declaration?.type === "FunctionDeclaration" && declaration.id) top.set(declaration.id.name, declaration);
        if (declaration?.type === "VariableDeclaration") for (const item of declaration.declarations) if (item.id.type === "Identifier") top.set(item.id.name, item);
    }
    const helper = !ast.body.some((node) => node.type === "ExportDefaultDeclaration");
    const roots = [];
    for (const node of ast.body) {
        if (node.type === "ImportDeclaration" || node.type === "FunctionDeclaration") continue;
        if (node.type === "IfStatement" && readsArgv(parser, node.test)) continue;
        if (node.type === "ExportDefaultDeclaration") roots.push(node.declaration);
        else if (node.type !== "ExportNamedDeclaration") roots.push(node);
        else if (node.declaration?.type === "VariableDeclaration" || (helper && node.declaration)) roots.push(node.declaration);
        else for (const s of node.specifiers) if (helper || (s.exported.name ?? s.exported.value) === "default") roots.push(top.get(s.local.name));
    }
    const reached = new Set();
    const queue = roots.filter(Boolean);
    while (queue.length > 0) {
        const node = queue.pop();
        if (reached.has(node)) continue;
        reached.add(node);
        parser.walk.full(node, (x) => {
            if (x.type === "Identifier" && top.has(x.name) && !reached.has(top.get(x.name))) queue.push(top.get(x.name));
        });
    }
    return reached;
}

// Visits the nodes of one function body (or statement), not those of the functions nested in it.
function ownNodes(root, visit) {
    const step = (node) => {
        if (node === null || typeof node !== "object" || typeof node.type !== "string") return;
        if (node !== root && isFunction(node)) return;
        visit(node);
        for (const value of Object.values(node)) {
            if (Array.isArray(value)) value.forEach(step);
            else if (value !== null && typeof value === "object") step(value);
        }
    };
    step(root);
}

// One scope (a function, or the reached top-level statements together): [{ line, kind, awaitLine? }]. Sets: an exported declaration and its declarator can both be reached.
function scopeFindings(nodes) {
    const saved = new Set();
    const assignments = new Set();
    const deletes = new Set();
    const awaits = [];
    for (const root of nodes) {
        ownNodes(root, (x) => {
            if (x.type === "VariableDeclarator" && x.id.type === "Identifier" && isGlobalB(x.init)) saved.add(x.id.name);
            if (x.type === "AssignmentExpression" && x.left.type === "Identifier" && isGlobalB(x.right)) saved.add(x.left.name);
            if (x.type === "AssignmentExpression" && isGlobalB(x.left)) assignments.add(x);
            if (x.type === "UnaryExpression" && x.operator === "delete" && isGlobalB(x.argument)) deletes.add(x);
            if ((x.type === "AwaitExpression" || (x.type === "ForOfStatement" && x.await)) && !awaits.includes(x)) awaits.push(x);
        });
    }
    const found = [...deletes].map((x) => ({ line: x.loc.start.line, kind: "delete" }));
    const isRestore = (x) => x.right.type === "Identifier" && saved.has(x.right.name);
    const real = [...assignments].filter(isRestore);
    for (const swap of [...assignments].filter((x) => !isRestore(x))) {
        const end = Math.min(...real.filter((x) => x.start > swap.end).map((x) => x.start), Infinity);
        const held = awaits.find((x) => x.start > swap.end && x.start < end);
        if (held) found.push({ line: swap.loc.start.line, kind: "await", awaitLine: held.loc.start.line });
        else if (end === Infinity) found.push({ line: swap.loc.start.line, kind: "unrestored" });
    }
    return found;
}

const REASONS = {
    await: (f) => "replaces globalThis.ß and awaits at line " + f.awaitLine + " before restoring it, without `serial`",
    unrestored: () => "replaces globalThis.ß and does not restore it in the same function, without `serial`",
    delete: () => "deletes globalThis.ß in the tester's process: the thread loses its ß (`serial` does not cover it); restore a saved copy",
};

// [{ line, reason }] for one selftest source; moduleSerial: the module has a root selftest.json.
export function checkSource(parser, source, moduleSerial = false) {
    const ast = parser.parse(source, { ecmaVersion: "latest", sourceType: "module", locations: true, allowHashBang: true });
    const exported = exportsOf(ast);
    const destructive = exported.get("destructive")?.init;
    const exempt = moduleSerial || exported.has("serial") || (destructive?.type === "Literal" && destructive.value === true);
    const reached = inProcess(parser, ast);
    const functions = new Set();
    for (const node of reached) {
        parser.walk.full(node, (x) => {
            if (isFunction(x)) functions.add(x);
        });
    }
    const found = [scopeFindings([...reached].filter((node) => !isFunction(node))), ...[...functions].map((fn) => scopeFindings([fn]))].flat();
    return found.filter((f) => f.kind === "delete" || !exempt).map((f) => ({ line: f.line, reason: REASONS[f.kind](f) }));
}

export function findViolations(parser, roots) {
    const { entries, failures } = inventory(roots);
    const violations = [];
    const modules = new Set();
    let total = 0;
    for (const { root, collection, module } of entries) {
        const moduleDir = path.join(root, collection, module);
        modules.add(collection + "/" + module);
        const moduleSerial = fs.existsSync(path.join(moduleDir, "selftest.json"));
        for (const file of selftestFiles(moduleDir, failures)) {
            total++;
            const rel = path.relative(process.cwd(), file).split(path.sep).join("/");
            const key = collection + "/" + module + "/" + path.relative(moduleDir, file).split(path.sep).join("/");
            try {
                for (const found of checkSource(parser, fs.readFileSync(file, "utf8"), moduleSerial)) violations.push({ rel, key, ...found });
            } catch (error) {
                failures.push("could not parse " + rel + ": " + error.message);
            }
        }
    }
    return { modules, total, violations, failures };
}

export function report(scan, allowEntries) {
    const { modules, total, violations, failures } = scan;
    if (failures.length > 0 || total === 0) {
        const err = [...failures, ...(failures.length === 0 ? ["no selftest file found"] : [])];
        return { code: 2, out: [], err: [...err, "selftest-global-swap: the tree could not be vetted — this is not a pass"] };
    }
    const listed = new Set(allowEntries);
    const flagged = new Set(violations.map((v) => v.key));
    const unlisted = violations.filter((v) => !listed.has(v.key));
    // Only for an inventoried module: another root set may not hold the file at all (as check-selftest-exports.mjs).
    const stale = allowEntries.filter((entry) => !flagged.has(entry) && modules.has(entry.split("/").slice(0, 2).join("/")));
    const census = new Map();
    for (const digest of CENSUS) census.set(digest, (census.get(digest) ?? 0) + 1);
    const added = allowEntries.filter((entry) => {
        const left = census.get(censusDigest(entry)) ?? 0;
        census.set(censusDigest(entry), left - 1);
        return left <= 0;
    });
    const out = unlisted.map((v) => v.rel + ":" + v.line + " " + v.reason);
    for (const entry of added) out.push("allow-list entry outside the frozen census (the list may only shrink; fix the selftest instead): " + entry);
    for (const entry of stale) out.push("stale allow-list entry (the file is no longer flagged; remove it, its CENSUS digest, and lower CEILING): " + entry);
    if (allowEntries.length > CEILING) out.push("allow-list grew: " + allowEntries.length + " entries over CEILING " + CEILING + " — it may only shrink; fix the selftest instead");
    if (allowEntries.length < CEILING && stale.length === 0) out.push("allow-list shrank to " + allowEntries.length + ": lower CEILING in " + path.basename(SELF) + " to match");
    if (out.length === 0) {
        const counts =
            total + " selftest files in " + modules.size + " modules; " + (violations.length - unlisted.length) + " finding(s) in allow-listed files of CEILING " + CEILING;
        return { code: 0, out: ["selftest-global-swap OK (" + counts + ")"], err: [] };
    }
    out.push("selftest-global-swap FAILED (" + unlisted.length + " finding(s) unlisted, " + added.length + " entr(ies) outside the census, " + stale.length + " stale)");
    out.push('  restore globalThis.ß before the next await (const saved = globalThis.ß; … globalThis.ß = saved), or declare export const serial = "<reason>"');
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
    const scan = findViolations(parser, args.length > 0 ? args.map((arg) => path.resolve(arg)) : [process.cwd()]);
    if (process.argv.includes("--list")) {
        for (const failure of scan.failures) process.stderr.write(failure + "\n");
        for (const key of new Set(scan.violations.map((v) => v.key))) process.stdout.write(key + "\n");
        process.exit(scan.failures.length > 0 ? 2 : 0);
    }
    const { code, out, err } = report(scan, readAllowList(ALLOW_FILE));
    for (const line of err) process.stderr.write(line + "\n");
    for (const line of out) process.stdout.write(line + "\n");
    process.exit(code);
}
