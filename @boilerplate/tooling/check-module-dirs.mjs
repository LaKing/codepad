#!/usr/bin/env node
// @DOC Boot-free check that every directory inside a module is wired by a loader or accepted by a reviewed allow-list (module-dirs-allow.mjs).
//
// A directory no loader reads is silently ignored at boot: a misspelt `hook/`, a `run@admn/`, a
// `permissions@admin/` (folder registries match the name exactly) or a leftover of a retired
// loader. The modules are check-module-names.mjs's inventory; the rule covers the direct child
// directories of every module, as `Context.folders` does (module-manager.mjs, classifyEntry).
//
// The known names are DERIVED from the wiring code of every module .mjs file (selftest directories
// excluded: their fixtures fake loaders), never listed here; the declaring forms are in
// @boilerplate-loaders/documentation.md (Every module directory is wired). The pattern directories
// mirror database-patterns: one per patterns/ file of any module (a type is declared by the module that owns its factory), keyed as
// ß.loadFolderFunctions keys it. Calls are read from the acorn AST with string-literal arguments
// only, so a call quoted in a comment, a string or a template declares nothing. A @module-directory
// tag is read from the parser's comments only, and a tag line holding anything but names is
// reported, never half-read.
//
// The allow-lists: the framework's check-module-dirs.allow.txt for every module, and an optional
// module-dirs.allow.txt at a scanned root for that application's own modules only (every collection
// framework-collections.txt does not name).
//
// Usage: node @boilerplate/tooling/check-module-dirs.mjs [<root>...]  (no root: the working directory)
//
// Exit codes: 0 clean, 1 a violation (an unknown directory as <dir>:1, a malformed tag as
// <file>:<line>, an allow-list entry without a reason, matching nothing, now wired or naming a
// framework module from an application list as <allow-list>:<line>, framework-collections.txt
// differing from the framework checkout's collections as <declaration>:<line>), 2 the tree, an
// allow-list or framework-collections.txt could not be read, a module file could not be parsed, or
// no loader declaration was found (not a pass).

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { inventory } from "./check-module-names.mjs";
import { isDirectory } from "./check-loader-selftest-dirs.mjs";
import { loadParser } from "./import-specifiers.mjs";
import { APPLICATION_FILE, FRAMEWORK_FILE, allowEntry, readAllowLists, reportEntries } from "./module-dirs-allow.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const SELFTEST_DIR = /^selftest(?:@|$)/;
const NAME = /^[\w.@:*-]+$/;
const TAG = /^\s*\*?\s*@module-directory(?=\s|$)(.*)$/;

const nameOf = (node) => (node?.type === "Identifier" ? node.name : node?.type === "MemberExpression" && !node.computed ? node.property?.name : undefined);
const isString = (node) => node?.type === "Literal" && typeof node.value === "string";

// Script snippets (CLI runbooks) use a top-level return; check-service-factory-imposes.mjs accepts them the same way.
function parse(parser, source, comments) {
    const options = { ecmaVersion: "latest", sourceType: "module", locations: true, allowHashBang: true, onComment: comments };
    try {
        return parser.parse(source, options);
    } catch {
        comments.length = 0;
        return parser.parse(source, { ...options, allowReturnOutsideFunction: true });
    }
}

// The names one file declares, as { glob, line }, and the lines of its malformed tags.
function declarations(parser, source) {
    const comments = [];
    const ast = parse(parser, source, comments);
    const found = [];
    const constants = new Map();
    const includes = [];
    parser.walk.full(ast, (node) => {
        if (node.type === "VariableDeclaration" && node.kind === "const") {
            for (const d of node.declarations) if (d.id.type === "Identifier" && isString(d.init)) constants.set(d.id.name, d.init.value);
        }
        if (node.type !== "CallExpression") return;
        const [callee, args, line] = [nameOf(node.callee), node.arguments, node.loc.start.line];
        if (callee === "loadTargetDirectories" && isString(args[0])) found.push({ glob: args[0].value, line }, { glob: args[0].value + "@*", line });
        if (callee === "loadModulesFolderFunctions" && isString(args[0])) found.push({ glob: args[0].value, line });
        if (callee === "loadFolderFunctions" && args.some(isString)) found.push({ glob: args.find(isString).value, line });
        if (callee === "includes" && nameOf(node.callee.object) === "folders") includes.push({ arg: args[0], line });
    });
    for (const { arg, line } of includes) {
        if (isString(arg)) found.push({ glob: arg.value, line });
        else if (arg?.type === "Identifier" && constants.has(arg.name)) found.push({ glob: constants.get(arg.name), line });
    }
    const malformed = [];
    for (const comment of comments) {
        for (const [offset, text] of comment.value.split("\n").entries()) {
            const tag = TAG.exec(text);
            if (!tag) continue;
            const line = comment.loc.start.line + offset;
            const names = tag[1].trim().split(/\s+/);
            if (names[0] === "" || !names.every((name) => NAME.test(name))) malformed.push(line);
            else for (const glob of names) found.push({ glob, line });
        }
    }
    return { found, malformed };
}

// `*` matches one name segment; a literal never matches a longer name.
function globRule(glob, source) {
    const pattern = glob.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]+");
    return { glob, source, test: new RegExp("^" + pattern + "$") };
}

function sourceFiles(dir, readdir, files = []) {
    let children;
    try {
        children = readdir(dir, { withFileTypes: true });
    } catch {
        return files;
    }
    for (const child of children) {
        if (child.name === "node_modules" || child.name.startsWith(".") || SELFTEST_DIR.test(child.name)) continue;
        const full = path.join(dir, child.name);
        if (isDirectory(dir, child)) sourceFiles(full, readdir, files);
        else if (child.name.endsWith(".mjs")) files.push(full);
    }
    return files;
}

// ß.loadFolderFunctions keys a file by its first dot segment, or the second after a numeric prefix.
function folderKey(file) {
    const names = file.split(".");
    return names[0] !== "" && !Number.isNaN(Number(names[0])) ? names[1] : names[0];
}

export function deriveRules(parser, modules, display, failures, malformed, readdir = fs.readdirSync) {
    const rules = [];
    for (const { root, collection, module } of modules) {
        const moduleDir = path.join(root, collection, module);
        for (const file of sourceFiles(moduleDir, readdir)) {
            let declared;
            try {
                declared = declarations(parser, fs.readFileSync(file, "utf8"));
            } catch (error) {
                failures.push("could not parse " + display(file) + ": " + error.message);
                continue;
            }
            for (const { glob, line } of declared.found) rules.push(globRule(glob, display(file) + ":" + line));
            for (const line of declared.malformed) malformed.push(display(file) + ":" + line);
        }
        const patternsDir = path.join(moduleDir, "patterns");
        if (!fs.existsSync(patternsDir)) continue;
        for (const file of readdir(patternsDir)) {
            if (file.endsWith(".mjs")) rules.push(globRule(folderKey(file), display(path.join(patternsDir, file)) + ":1"));
        }
    }
    return rules;
}

export function scan(parser, roots, bare, frameworkFile = FRAMEWORK_FILE) {
    const { entries: modules, failures } = inventory(roots);
    const display = (full) => (bare ? path.relative(roots[0], full) : full);
    const malformed = [];
    const rules = deriveRules(parser, modules, display, failures, malformed);
    const lists = readAllowLists(roots, modules, failures, frameworkFile);
    const unknown = [];
    let directories = 0;
    for (const owner of modules) {
        const dir = path.join(owner.root, owner.collection, owner.module);
        let children;
        try {
            children = fs.readdirSync(dir, { withFileTypes: true });
        } catch (error) {
            failures.push("could not read " + dir + ": " + (error.code ?? error.message));
            continue;
        }
        for (const child of children) {
            // node_modules/ holds installed dependencies (npm.sh), not module source.
            if (child.name === "node_modules" || !isDirectory(dir, child)) continue;
            directories += 1;
            if (rules.some((rule) => rule.test.test(child.name))) continue;
            const entry = allowEntry(lists, owner, child.name);
            if (entry) entry.used += 1;
            else unknown.push(path.join(dir, child.name));
        }
    }
    const kept = unknown.filter((p) => !untracked(p)).map(display);
    for (const list of lists) list.file = display(list.file);
    return { modules: modules.length, directories, rules, malformed, lists, unknown: kept.sort(), failures };
}

// Not module source: an empty directory (Git cannot carry one, so nothing is there to wire) or a
// git-ignored one (local build output, an application's ignored render
// sources). Asked per directory in the repository that really holds it: an application reaches the
// framework's collections through symlinks, and one `git check-ignore` call over paths of two
// repositories fails as a whole ("beyond a symbolic link"). A tree without Git checks every directory.
function untracked(dir) {
    const real = fs.realpathSync(dir);
    if (fs.readdirSync(real).length === 0) return true;
    return spawnSync("git", ["check-ignore", "-q", real], { cwd: path.dirname(real) }).status === 0;
}

export function report(result) {
    const { modules, directories, rules, malformed, lists, unknown, failures } = result;
    const out = unknown.map((dir) => dir + ":1 directory is wired by no loader and is not on the allow-list");
    for (const at of malformed) out.push(at + " malformed @module-directory tag: a comment line holding the tag and directory names only");
    reportEntries(lists, rules, out);
    if (failures.length > 0 || rules.length === 0) {
        const err = [...failures];
        if (rules.length === 0) err.push("no loader declaration found");
        err.push("module-dirs: the tree could not be vetted — this is not a pass");
        return { code: 2, out, err };
    }
    if (out.length === 0) {
        const entries = lists.reduce((n, list) => n + list.entries.length, 0);
        const allowed = entries + " allow-list entries in " + lists.length + " list(s)";
        const counts = directories + " directories in " + modules + " modules, " + rules.length + " loader declarations, " + allowed;
        return { code: 0, out: ["module-dirs OK (" + counts + ")"], err: [] };
    }
    out.push("module-dirs FAILED (" + out.length + " finding" + (out.length === 1 ? "" : "s") + ")");
    out.push("  wire the directory by a loader, rename it to the loader's name, remove it, or add it with a reason to " + lists[0].file);
    out.push("  (a framework module) or to the application root's " + APPLICATION_FILE + " (an application's own module)");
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
    const { code, out, err } = report(scan(parser, args.length > 0 ? args : [process.cwd()], args.length === 0));
    for (const line of err) process.stderr.write(line + "\n");
    for (const line of out) process.stdout.write(line + "\n");
    process.exit(code);
}
