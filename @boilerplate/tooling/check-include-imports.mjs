#!/usr/bin/env node
// @DOC Boot-free check that no file imports another module's include/ (Modularity 02), against a shrink-only allow-list of known violations.
// @gate-scope tree: an application's modules follow the same rule, so offline-gates.mjs --framework runs this on the root, application included.
//
// The rule (@boilerplate/documentation.md § Includes): any file of a module may import its own
// include/ by any path; a file of another module may not. A target is in an include/ when a
// directory of its path below <collection>/<module>/ is named "include", at any depth (aid/include/,
// vue/include/). Modules and the file walk are check-relative-imports.mjs's; .vue sources are
// walked as well and their <script> blocks parsed. Sources outside every module are not checked.
//
// Import forms read from the AST, each resolved to the module it reaches:
//   a string specifier of import, export … from or import(): relative (as a URL against the file,
//     so a cross-module one fails check-relative-imports.mjs too) or the Vue "@/<module>/…" alias
//     (the build root holds every module's vue directory under its name, names are unique);
//   this.import(<value>): joined to the module root, as core/module-manager.mjs does; not in a file
//     that overrides a context's import (overrideLine in import-sites.mjs), where it is not the
//     module's own: check-relative-imports.mjs reports such a call as unvetted;
//   a computed import(<value>): a value known in full is judged as a string specifier; one with
//     a run-time prefix (ß.CWD + "/<collection>/…") by its normalized known tail (piecesOf in
//     computed-specifiers.mjs).
// A path that is only read as text or handed to a child process is not an import and is not seen.
//
// Usage:
//   node @boilerplate/tooling/check-include-imports.mjs           # this project root
//   node @boilerplate/tooling/check-include-imports.mjs --list    # print every violation in allow-list form
//
// An application's own known violations: <gate>.allow.txt at the root (application-allow-lists.mjs).
//
// Exit codes: 0 clean, 1 a violation outside the allow-list, an entry outside the census, a stale
// entry or a count off CEILING, 2 the tree could not be vetted (unparsable file).

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadParser } from "./import-specifiers.mjs";
import { censusDigest, moduleOf, readAllowList, walk } from "./check-relative-imports.mjs";
import { constantsOf, known, piecesOf } from "./computed-specifiers.mjs";
import { isImportCall, overrideLine } from "./import-sites.mjs";
import { applyApplicationLists, exitIfUnreadable, pathOwner, readApplicationLists } from "./application-allow-lists.mjs";

const SUFFIXES = ["general", "loaders", "modules"];
const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const ALLOW_FILE = path.join(path.dirname(SELF), "check-include-imports.allow.txt");
const SCRIPT = /(<script\b[^>]*>)([\s\S]*?)<\/script>/g;

// The ratchet, as in check-relative-imports.mjs. CEILING: the allow-list holds exactly this many
// entries; a fix removes its entry and lowers CEILING. CENSUS: the first 12 hex digits of the
// SHA-256 of every entry as frozen on 2026-10-09; an entry outside it is refused, so an exception
// cannot be swapped for a new one at equal count. Neither part is ever extended. Both reached zero:
// any entry of check-include-imports.allow.txt is now outside the census and fails.
export const CEILING = 0;
const CENSUS = [];

function isCollection(name) {
    return SUFFIXES.some((suffix) => name.endsWith("-" + suffix));
}

// Whether a directory of the module-relative remainder of parts (from index first on) is "include".
function inInclude(parts, first) {
    return parts.slice(first, -1).includes("include");
}

// { module, target } reached by a root-relative path, or null outside every module's include/.
function reachedByPath(rel) {
    const owner = rel === null ? null : moduleOf(rel);
    return owner !== null && inInclude(rel.split("/"), 2) ? { module: owner, target: rel } : null;
}

function relativeTarget(root, file, specifier) {
    try {
        return path
            .relative(root, fileURLToPath(new URL(specifier, pathToFileURL(file))))
            .split(path.sep)
            .join("/");
    } catch {
        return null;
    }
}

function bySpecifier(root, file, rel, specifier) {
    if (specifier.startsWith("@/")) {
        const parts = specifier.split("/");
        if (parts.length < 3 || !inInclude(parts, 2)) return null;
        const own = rel.split("/")[1];
        return { module: parts[1] === own ? moduleOf(rel) : parts[1], target: specifier };
    }
    if (specifier.startsWith(".") || specifier.startsWith("/") || specifier.startsWith("file:")) return reachedByPath(relativeTarget(root, file, specifier));
    return null;
}

function byComputed(root, file, rel, pieces) {
    const last = pieces.lastIndexOf(null);
    if (last < 0) return bySpecifier(root, file, rel, pieces.join(""));
    // A run-time prefix (ß.CWD, a repository root) stands for the project root: the known tail is
    // normalized first, so "<collection>/a/../b/include/x.mjs" reaches b, then read from its first
    // collection directory on.
    const parts = path.posix.normalize("/" + pieces.slice(last + 1).join("")).split("/");
    const start = parts.findIndex(isCollection);
    return start < 0 ? null : reachedByPath(parts.slice(start).join("/"));
}

// Every import of one parsed script: { line, form, reached } with reached as by* return.
function importsOf(parser, root, file, rel, script, offset) {
    // allowReturnOutsideFunction: function-body scripts, as in import-specifiers.mjs.
    const ast = parser.parse(script, {
        ecmaVersion: "latest",
        sourceType: "module",
        locations: true,
        allowHashBang: true,
        allowAwaitOutsideFunction: true,
        allowReturnOutsideFunction: true,
    });
    const constants = constantsOf(parser, ast);
    const overridden = overrideLine(parser, ast) !== null;
    const found = [];
    const add = (node, form, reached) => reached !== null && found.push({ line: node.loc.start.line + offset, form, reached });
    parser.walk.full(ast, (node) => {
        const source = node.source;
        if (["ImportDeclaration", "ExportAllDeclaration", "ExportNamedDeclaration", "ImportExpression"].includes(node.type) && source) {
            if (source.type === "Literal" && typeof source.value === "string") add(node, source.value, bySpecifier(root, file, rel, source.value));
            else if (node.type === "ImportExpression") add(node, "import(…)", byComputed(root, file, rel, piecesOf(source, file, constants)));
            return;
        }
        if (!isImportCall(node) || node.callee.object.type !== "ThisExpression" || overridden) return;
        const value = node.arguments.length > 0 ? known(piecesOf(node.arguments[0], file, constants)) : null;
        if (value !== null) add(node, "this.import(" + JSON.stringify(value) + ")", reachedByPath(path.posix.join(moduleOf(rel), value)));
    });
    return found;
}

// [{ script, offset }]: the whole file, or each <script> block of a .vue file with its line offset.
function scriptsOf(file, text) {
    if (!file.endsWith(".vue")) return [{ script: text, offset: 0 }];
    return [...text.matchAll(SCRIPT)].map((match) => ({ script: match[2], offset: text.slice(0, match.index + match[1].length).split("\n").length - 1 }));
}

export function findViolations(parser, root) {
    const files = [];
    const seen = new Set();
    for (const name of fs.readdirSync(root).sort()) {
        if (isCollection(name)) walk(path.join(root, name), files, seen, [".mjs", ".vue"]);
    }
    const violations = [];
    const failures = [];
    for (const file of files) {
        const rel = path.relative(root, file).split(path.sep).join("/");
        const own = moduleOf(rel);
        if (own === null) continue;
        try {
            const text = fs.readFileSync(file, "utf8");
            for (const { script, offset } of scriptsOf(file, text)) {
                for (const { line, form, reached } of importsOf(parser, root, file, rel, script, offset)) {
                    if (reached.module !== own) violations.push({ rel, line, form, own, ...reached });
                }
            }
        } catch (error) {
            failures.push(rel + ": " + error.message);
        }
    }
    return { files: files.length, violations, failures };
}

export function report(parser, root, allowEntries, applications = []) {
    const { files, violations, failures } = findViolations(parser, root);
    const out = [];
    const err = [];
    if (failures.length > 0) {
        err.push(...failures.map((failure) => "could not parse " + failure));
        err.push("include-imports: the tree could not be vetted — this is not a pass");
        return { code: 2, out, err };
    }
    // Entries are "<file> <target>", not file:line, so an edit above an import keeps its entry.
    const pending = new Map();
    for (const entry of allowEntries) pending.set(entry, (pending.get(entry) ?? 0) + 1);
    const rest = violations.filter((violation) => {
        const key = violation.rel + " " + violation.target;
        const left = pending.get(key) ?? 0;
        pending.set(key, left - 1);
        return left <= 0;
    });
    const app = applyApplicationLists("include-imports", applications, rest, { keyOf: (v) => v.rel + " " + v.target, ownerOf: pathOwner(root), multiset: true });
    const unlisted = app.unlisted;
    const stale = [...pending].flatMap(([entry, left]) => Array(Math.max(left, 0)).fill(entry));
    const census = new Map();
    for (const digest of CENSUS) census.set(digest, (census.get(digest) ?? 0) + 1);
    const added = allowEntries.filter((entry) => {
        const left = census.get(censusDigest(entry)) ?? 0;
        census.set(censusDigest(entry), left - 1);
        return left <= 0;
    });

    for (const v of unlisted) out.push(v.rel + ":" + v.line + " " + v.form + " imports " + v.target + " from the include/ of " + v.module);
    for (const entry of added) out.push("allow-list entry outside the frozen census (the list may only shrink; fix the import instead): " + entry);
    for (const entry of stale) out.push("stale allow-list entry (no such import any more; remove it and lower CEILING): " + entry);
    if (allowEntries.length > CEILING) out.push("allow-list grew: " + allowEntries.length + " entries over CEILING " + CEILING + " — it may only shrink; fix the import instead");
    if (allowEntries.length < CEILING && stale.length === 0) out.push("allow-list shrank to " + allowEntries.length + ": lower CEILING in " + path.basename(SELF) + " to match");
    out.push(...app.failures);
    const failed = out.length > 0;
    out.push(...app.info);
    if (!failed) {
        out.push("include-imports OK (" + files + " files, " + violations.length + " allow-listed of CEILING " + CEILING + ")");
        return { code: 0, out, err };
    }
    out.push("include-imports FAILED (" + unlisted.length + " violation(s) not allow-listed, " + added.length + " entr(ies) outside the census, " + stale.length + " stale)");
    out.push("  include/ is private to its module: reach another module through ß.module.X with this.ingress/this.impose");
    return { code: 1, out, err };
}

// Same entry-point test as check-module-names.mjs: argv[1] keeps the typed path while the ESM
// main entry is a realpath, so an uplinked @boilerplate would otherwise skip the CLI body.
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
    const root = process.cwd();
    if (process.argv.includes("--list")) {
        const { violations, failures } = findViolations(parser, root);
        for (const failure of failures) process.stderr.write("could not parse " + failure + "\n");
        for (const v of violations) process.stdout.write(v.rel + " " + v.target + "\n");
        process.exit(failures.length > 0 ? 2 : 0);
    }
    const application = readApplicationLists("include-imports", [root]);
    exitIfUnreadable("include-imports", application.failures);
    const { code, out, err } = report(parser, root, readAllowList(ALLOW_FILE), application.lists);
    for (const line of err) process.stderr.write(line + "\n");
    for (const line of out) process.stdout.write(line + "\n");
    process.exit(code);
}
