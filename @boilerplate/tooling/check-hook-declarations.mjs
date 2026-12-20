#!/usr/bin/env node
// @DOC Boot-free check that hooks are declared: every referenced hook has a handler and every handler's hook is called, unless annotated.
//
// Handlers are the .mjs files directly inside a module's hooks/ or hooks@<suffix>/ directory; the
// hook name is the file name up to the first "." or "@", as @boilerplate-loaders/hooks/module.mjs
// reads it. Suffixes are not evaluated: a handler counts whatever thread or mode loads it.
//
// References are ß.hooks.<name> and this.hooks.<name> in every .mjs file under the roots (the
// namespace-scan walk, @boilerplate core included), named by an identifier, a string or template
// literal, or a file-level string const. A reference that only tests existence (typeof, !, ==/!=/===/!==,
// an if/?:/while test, the left of &&, a ß.is…( argument) is a PROBE; any other is a CALL, because the
// hook is called or escapes to be called later (this.impose(ß.hooks.X), .active run by a custom
// invoker). Assignment and delete targets are neither. The loader module that owns ß.hooks is skipped.
//
// Annotations, in a comment:
//   @hook-optional(name, …) reason  an optional extension point or probe: no handler, or no caller, in
//                                   the scanned tree is fine. It must sit in a file that references or
//                                   handles the hook; an application that handles it does not make it stale.
//                                   In a file that references the hook it excuses a missing handler,
//                                   tree-wide; in a file that only handles it, it excuses that file's
//                                   handler alone from "nothing calls". Another file's uncalled handler is
//                                   never excused.
//   @hook-dynamic(name, …) reason   on a computed-name site (its line or the one above): the names it
//                                   may reach count as references; () reaches only existing hooks.
//
// Usage:
//   node @boilerplate/tooling/check-hook-declarations.mjs            # this project root
//   node @boilerplate/tooling/check-hook-declarations.mjs <root>...  # every ß.REPOSITORIES entry
//
// Exit codes: 0 clean, 1 a violation, 2 the tree could not be vetted (unparsable file, no module).

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadParser } from "./import-specifiers.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const SCAN = path.join(path.dirname(SELF), "../../@system-modules/namespace-scan/run/scan.mjs");
const ANNOTATION = /@hook-(optional|dynamic)\(([^)]*)\)/g;
const TESTS = new Set(["IfStatement", "ConditionalExpression", "WhileStatement"]);
// A comparison never invokes the hook, whatever it is compared with (undefined, null, a typeof result).
const EQUALITY = new Set(["==", "!=", "===", "!=="]);

const isBeta = (node) => node?.type === "Identifier" && node.name === "ß";
const isHooksObject = (node) =>
    node?.type === "MemberExpression" && !node.computed && node.property?.name === "hooks" && (isBeta(node.object) || node.object?.type === "ThisExpression");
const isTypeGuard = (callee) => callee?.type === "MemberExpression" && isBeta(callee.object) && /^is([A-Z]|$)/.test(callee.property?.name ?? "");

// The static name of a member's property, or null when it is computed at run time.
function staticName(member, constants) {
    const key = member.property;
    if (!member.computed) return key.name;
    if (key.type === "Literal" && typeof key.value === "string") return key.value;
    if (key.type === "TemplateLiteral" && key.expressions.length === 0) return key.quasis[0].value.cooked;
    if (key.type === "Identifier" && constants.has(key.name)) return constants.get(key.name);
    return null;
}

// acorn-walk has no parent links; the classification needs the ancestors up to the call.
function visit(node, parents, fn) {
    fn(node, parents);
    parents.push(node);
    for (const value of Object.values(node)) {
        if (Array.isArray(value)) for (const child of value) if (child && typeof child.type === "string") visit(child, parents, fn);
        if (value && typeof value.type === "string") visit(value, parents, fn);
    }
    parents.pop();
}

// The names a binding pattern declares; a default value (AssignmentPattern.right) and a property key bind nothing.
function bound(pattern, out) {
    if (pattern?.type === "Identifier") out.push(pattern.name);
    else if (pattern) for (const child of [pattern.left, pattern.argument, pattern.value, ...(pattern.properties ?? []), ...(pattern.elements ?? [])]) bound(child, out);
}

// A file-level string const names a hook only when nothing else in the file binds that name: a parameter,
// local or catch binding could shadow it at the reference site, and a scope analysis is not worth its size.
function fileConstants(ast) {
    const names = [];
    visit(ast, [], (node) => {
        if (node.type === "VariableDeclarator") bound(node.id, names);
        else if (node.type === "CatchClause") bound(node.param, names);
        else if (node.type.includes("Function")) for (const param of [node.id, ...node.params]) bound(param, names);
        else if (/^(Class|Import)/.test(node.type)) bound(node.id ?? node.local, names);
    });
    const constants = new Map();
    for (const statement of ast.body) {
        const declaration = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
        if (declaration?.type !== "VariableDeclaration" || declaration.kind !== "const") continue;
        for (const { id, init } of declaration.declarations) {
            const unique = names.filter((name) => name === id.name).length === 1;
            if (unique && id.type === "Identifier" && init?.type === "Literal" && typeof init.value === "string") constants.set(id.name, init.value);
        }
    }
    return constants;
}

// What a direct call passes, without the values: the keys of an object, "…" for anything else. Null when the hook escapes uncalled.
function passed(member, parents) {
    const call = parents.findLast((p) => p.type !== "ChainExpression");
    if (call?.type !== "CallExpression" || call.callee !== member) return null;
    const keys = (object) => object.properties.map((p) => (p.type === "SpreadElement" ? "…" : (p.key.name ?? String(p.key.value)))).sort();
    return "(" + call.arguments.map((a) => (a.type === "ObjectExpression" ? "{ " + keys(a).join(", ") + " }" : a.type === "SpreadElement" ? "...…" : "…")).join(", ") + ")";
}

// The parameters of a handler's default export as written, or "" when it is no function literal.
function takes(ast, source) {
    const exported = ast.body.find((statement) => statement.type === "ExportDefaultDeclaration")?.declaration;
    return exported?.params ? "(" + exported.params.map((p) => source.slice(p.start, p.end).replace(/\s+/g, " ")).join(", ") + ")" : "";
}

function usage(member, parents) {
    let node = member;
    let i = parents.length - 1;
    while (parents[i]?.type === "ChainExpression") node = parents[i--];
    const parent = parents[i];
    if (parent?.type === "AssignmentExpression" && parent.left === node) return "assign";
    if (parent?.type === "UnaryExpression") return parent.operator === "delete" ? "assign" : ["typeof", "!"].includes(parent.operator) ? "probe" : "call";
    if (TESTS.has(parent?.type) && parent.test === node) return "probe";
    if (parent?.type === "BinaryExpression" && EQUALITY.has(parent.operator)) return "probe";
    if (parent?.type === "LogicalExpression" && parent.operator === "&&" && parent.left === node) return "probe";
    if (parent?.type === "CallExpression" && parent.callee !== node && isTypeGuard(parent.callee)) return "probe";
    return "call";
}

// Script snippets (CLI runbooks) use a top-level return; the namespace scan accepts them the same way.
function parse(parser, source, comments) {
    const options = { ecmaVersion: "latest", sourceType: "module", locations: true, allowHashBang: true, onComment: comments };
    try {
        return parser.parse(source, options);
    } catch {
        comments.length = 0;
        return parser.parse(source, { ...options, allowReturnOutsideFunction: true });
    }
}

function annotations(comments, rel) {
    const found = [];
    for (const comment of comments) {
        for (const match of comment.value.matchAll(ANNOTATION)) {
            const names = match[2].match(/[^\s,]+/g) ?? [];
            const line = comment.loc.start.line + comment.value.slice(0, match.index).split("\n").length - 1;
            found.push({ kind: match[1], names, rel, line, used: false });
        }
    }
    return found;
}

function scanFile(parser, file, rel, scan) {
    const comments = [];
    const source = fs.readFileSync(file, "utf8");
    const ast = parse(parser, source, comments);
    const constants = fileConstants(ast);
    const notes = annotations(comments, rel);
    scan.annotations.push(...notes);
    visit(ast, [], (node, parents) => {
        if (node.type !== "MemberExpression" || !isHooksObject(node.object)) return;
        const kind = usage(node, parents);
        if (kind === "assign") return;
        const line = node.loc.start.line;
        const name = staticName(node, constants);
        if (name !== null) return scan.references.push({ name, kind, rel, line, passed: passed(node, parents) });
        const note = notes.find((n) => n.kind === "dynamic" && (n.line === line || n.line === line - 1));
        if (!note) return scan.dynamic.push({ rel, line });
        note.used = true;
        for (const named of note.names) scan.references.push({ name: named, kind, rel, line, passed: passed(node, parents) });
    });
    return { ast, takes: takes(ast, source) };
}

export async function scanTree(parser, roots) {
    const { walkFiles, buildModuleMap } = await import(pathToFileURL(SCAN).href);
    const modules = buildModuleMap(roots);
    const registry = [...modules.values()].filter((info) => fs.existsSync(path.join(info.dir, "ß.hooks.mjs"))).map((info) => info.dir + path.sep);
    const handlerFiles = new Map();
    for (const info of modules.values()) {
        for (const dir of fs.readdirSync(info.dir)) {
            const full = path.join(info.dir, dir);
            if ((dir !== "hooks" && !dir.startsWith("hooks@")) || !fs.statSync(full).isDirectory()) continue;
            for (const file of fs.readdirSync(full)) if (file.endsWith(".mjs")) handlerFiles.set(path.join(full, file), file.split(/[@.]/)[0]);
        }
    }
    const scan = { modules: modules.size, files: 0, handlers: [], references: [], dynamic: [], annotations: [], failures: [] };
    const list = [];
    for (const root of roots) walkFiles(root, list);
    for (const file of [...new Set(list)].sort()) {
        // This file is skipped too: its header spells out the annotation syntax. walkFiles yields the path as
        // walked, so under a symlinked @boilerplate only the realpath matches SELF.
        if (registry.some((dir) => file.startsWith(dir)) || fs.realpathSync(file) === SELF) continue;
        scan.files++;
        const rel = path.relative(process.cwd(), file).split(path.sep).join("/");
        try {
            const { ast, takes: parameters } = scanFile(parser, file, rel, scan);
            const line = ast.body.find((statement) => statement.type === "ExportDefaultDeclaration")?.loc.start.line ?? 1;
            if (handlerFiles.has(file)) scan.handlers.push({ name: handlerFiles.get(file), rel, line, parameters });
        } catch (error) {
            scan.failures.push(rel + ": " + error.message);
        }
    }
    return scan;
}

// The names declared optional, and a line for every @hook-optional that names nothing or a hook its
// own file neither references nor handles. An annotation in a file that references the hook excuses a
// missing handler, tree-wide (`optional`); one in a file that only handles it excuses that file's handler
// alone from "nothing calls" (`ownHandler`). Neither excuses another file's uncalled handler, so where an
// optional collection (Fox) is composed its handlers are judged exactly as without the annotation.
function optionalHooks(scan) {
    const referenced = new Set(scan.references.map((x) => x.rel + " " + x.name));
    const handled = new Set(scan.handlers.map((x) => x.rel + " " + x.name));
    const optional = new Set();
    const ownHandler = new Set();
    const misplaced = [];
    for (const n of scan.annotations.filter((n) => n.kind === "optional")) {
        if (n.names.length === 0) misplaced.push(n.rel + ":" + n.line + " @hook-optional() names no hook");
        for (const name of n.names) {
            const key = n.rel + " " + name;
            if (referenced.has(key)) optional.add(name);
            else if (handled.has(key)) ownHandler.add(key);
            else misplaced.push(n.rel + ":" + n.line + " @hook-optional(" + name + ") in a file that neither references nor handles it");
        }
    }
    return { optional, ownHandler, misplaced };
}

export function report(scan) {
    const out = [];
    const err = [];
    if (scan.failures.length > 0 || scan.modules === 0) {
        err.push(...scan.failures.map((failure) => "could not parse " + failure));
        if (scan.modules === 0) err.push("no module found under the given root(s)");
        err.push("hook-declarations: the tree could not be vetted — this is not a pass");
        return { code: 2, out, err };
    }
    const handled = new Set(scan.handlers.map((h) => h.name));
    const called = new Set(scan.references.filter((r) => r.kind === "call").map((r) => r.name));
    const { optional, ownHandler, misplaced } = optionalHooks(scan);
    const missing = scan.references.filter((r) => !handled.has(r.name) && !optional.has(r.name));
    out.push(...new Set(missing.map((r) => r.rel + ":" + r.line + " ß.hooks." + r.name + " has no handler (no hooks*/" + r.name + "[.@]*.mjs file)")));
    for (const h of scan.handlers) {
        if (!called.has(h.name) && !ownHandler.has(h.rel + " " + h.name)) out.push(h.rel + ":" + h.line + " handler of hook " + h.name + ", which nothing calls");
    }
    for (const d of scan.dynamic) out.push(d.rel + ":" + d.line + " computed hook name without a @hook-dynamic(…) annotation");
    out.push(...misplaced);
    for (const n of scan.annotations.filter((n) => n.kind === "dynamic" && !n.used)) out.push(n.rel + ":" + n.line + " @hook-dynamic(…) on no computed ß.hooks[…] site");
    const counts = scan.modules + " modules, " + scan.files + " files, " + handled.size + " hooks with " + scan.handlers.length + " handlers";
    if (out.length === 0) {
        out.push("hook-declarations OK (" + counts + ", " + called.size + " hooks called; " + scan.annotations.length + " annotation(s))");
        return { code: 0, out, err };
    }
    out.push("hook-declarations FAILED (" + out.length + " violation(s); " + counts + ")");
    out.push("  every referenced hook has a handler and every handler's hook is called, unless annotated @hook-optional(name) or @hook-dynamic(name)");
    return { code: 1, out, err };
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
    const { code, out, err } = report(await scanTree(parser, args.length > 0 ? args.map((a) => path.resolve(a)) : [process.cwd()]));
    for (const line of err) process.stderr.write(line + "\n");
    for (const line of out) process.stdout.write(line + "\n");
    process.exit(code);
}
