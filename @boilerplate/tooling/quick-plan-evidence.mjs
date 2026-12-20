// @DOC Evidence checks of the quick-deploy plan: the planner reads the candidate receipt's files only, they equal the receipt, and a changed file's imports resolve.
//
// quick-plan.mjs prints a host only where the last two hold. The reload planner (reload-plan.mjs, reload-hosting.mjs) reads
// the source checkout, while the deploy ships the release selection (release-worktree.mjs). receiptView hides what the
// release does not carry (a build output git ignores); a receipted file that is missing or differs could change which
// threads the planner names, so it makes every line unknown.
import fs from "node:fs";
import path from "node:path";
import { builtinModules } from "node:module";
import { sha256File } from "./release-receipt.mjs";

const COLLECTION = /-(general|loaders|modules)$/;
const CODE_UNCHECKED = /\.(vue|cjs|ts|tsx|jsx|mts|cts)$/;
const SOURCE_NODES = new Set(["ImportDeclaration", "ExportAllDeclaration", "ExportNamedDeclaration"]);

// What the planner can read below a module, as path segments [collection, module, ...]: check-module-names.mjs
// inventory() takes every directory of a collection as a module (dot names too); below a module, walk() in
// reload-hosting.mjs and sourceFiles() in check-module-dirs.mjs skip node_modules and dot names, while deriveRules
// reads every <module>/patterns/ entry whose name ends in .mjs. The walk and the receipt keys use this one rule.
function visible(segs) {
    if (segs.length < 3 || !COLLECTION.test(segs[0])) return false;
    return segs.slice(2).every((name, i) => name !== "node_modules" && (!name.startsWith(".") || (i === 1 && segs[2] === "patterns" && name.endsWith(".mjs"))));
}

// fs.readdirSync over the checkout as the release ships it: below root only names that lead to a receipted file. The
// planner walks with it, so a file the release leaves out can neither declare a reader nor fail to parse.
export function receiptView(root, receiptFiles) {
    const shipped = new Set();
    for (const name of Object.keys(receiptFiles)) for (let end = name.length; end > 0; end = name.lastIndexOf("/", end - 1)) shipped.add(name.slice(0, end));
    return (dir, options) => {
        const rel = path.relative(root, dir);
        if (rel.startsWith("..")) return fs.readdirSync(dir, options);
        const prefix = rel === "" ? "" : rel + "/";
        return fs.readdirSync(dir, options).filter((entry) => shipped.has(prefix + (entry.name ?? entry)));
    };
}

// The source tree as the planner sees it, by type only: no file is opened. bad: entries the planner could not read
// as a file or a directory (a FIFO would block it), dangling links below a module, and directory loops.
function walkSource(root, receiptFiles, readdir) {
    const files = new Map();
    const dirs = [];
    const bad = [];
    const tops = new Set(readdir(root).filter((name) => COLLECTION.test(name)));
    for (const name of Object.keys(receiptFiles)) if (COLLECTION.test(name.split("/")[0])) tops.add(name.split("/")[0]);
    const visit = (segs, stack) => {
        const rel = segs.join("/");
        const abs = path.join(root, ...segs);
        let stat;
        try {
            stat = fs.statSync(abs);
        } catch (error) {
            return bad.push([rel, error.code === "ENOENT" ? "missing or a dangling link" : "unreadable: " + error.code]);
        }
        if (stat.isFile() && segs.length > 2) return files.set(rel, abs);
        if (!stat.isDirectory()) return bad.push([rel, "not a regular file or directory"]);
        const real = fs.realpathSync(abs);
        if (stack.includes(real)) return bad.push([rel, "directory loop"]);
        if (segs.length > 1) dirs.push(rel);
        for (const name of readdir(abs).sort()) {
            const child = [...segs, name];
            // A collection's own files are not read; a dangling module link is skipped by inventory() as well.
            if (segs.length === 1 && !fs.statSync(path.join(abs, name), { throwIfNoEntry: false })?.isDirectory()) continue;
            if (segs.length > 1 && !visible(child)) continue;
            visit(child, [...stack, real]);
        }
    };
    for (const top of [...tops].sort()) visit([top], []);
    return { files, dirs, bad };
}

// AC5: every walked file is in the receipt with its receipted sha256, every visible receipt path is on disk, and every
// walked directory holds a receipt path (git ships no empty directory, yet the planner reads patterns/x.mjs/ as a
// declaration). Returns null, or the first difference and how many more there are. With readdir = receiptView() only
// the receipted files are compared, which is right for a planner that walks with the same view.
export function inputMismatch(root, receiptFiles, readdir = fs.readdirSync) {
    const { files, dirs, bad } = walkSource(root, receiptFiles, readdir);
    const found = [...bad];
    if (found.length === 0) {
        const expected = Object.keys(receiptFiles).filter((name) => visible(name.split("/")));
        const prefixes = new Set();
        for (const name of expected) {
            const segs = name.split("/");
            for (let i = 1; i < segs.length; i++) prefixes.add(segs.slice(0, i).join("/"));
        }
        for (const [rel, abs] of files) {
            if (!Object.hasOwn(receiptFiles, rel)) found.push([rel, "not in the candidate receipt"]);
            else if (sha256File(abs) !== receiptFiles[rel].sha256) found.push([rel, "differs from the candidate receipt"]);
        }
        for (const name of expected) if (!files.has(name)) found.push([name, "in the candidate receipt but missing"]);
        for (const dir of dirs) if (!prefixes.has(dir)) found.push([dir, "directory holds no receipted file"]);
    }
    if (found.length === 0) return null;
    return found[0][0] + " (" + found[0][1] + ")" + (found.length > 1 ? " [+" + (found.length - 1) + " more]" : "");
}

// A static specifier counts as resolved only where the receipt proves it: a Node built-in, or a plain relative .mjs/.js
// path to a receipted file. Packages live in node_modules, which no image carries; absolute paths and file: URLs name
// the checkout, not the host; %, ?, # and \ are read as URL syntax by Node.
function resolved(spec, rel, receiptFiles) {
    if (builtinModules.includes(spec.replace(/^node:/, ""))) return true;
    if (!/^\.\.?\//.test(spec) || /[%?#\\]/.test(spec) || !/\.(mjs|js)$/.test(spec)) return false;
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec));
    return !target.startsWith("../") && Object.hasOwn(receiptFiles, target);
}

// AC4: why the imports of an added or changed file are not proven, or null. Every dynamic import and every .import()
// call is unknown, whatever its argument: a thread loads what it names at run time.
export function importIssue(parser, rel, read, receiptFiles) {
    if (CODE_UNCHECKED.test(rel)) return "imports of this file type are not checked";
    if (!/\.(mjs|js)$/.test(rel)) return null;
    let ast;
    try {
        ast = parser.parse(read(), {
            ecmaVersion: "latest",
            sourceType: "module",
            locations: true,
            allowHashBang: true,
            allowAwaitOutsideFunction: true,
            allowReturnOutsideFunction: true,
        });
    } catch (error) {
        return "does not parse: " + error.message;
    }
    let issue = null;
    parser.walk.full(ast, (node) => {
        if (issue !== null) return;
        const line = node.loc.start.line;
        if (node.type === "ImportExpression") issue = "dynamic import at line " + line;
        else if (node.type === "CallExpression" && node.callee.type === "MemberExpression" && !node.callee.computed && node.callee.property.name === "import")
            issue = ".import() call at line " + line;
        else if (SOURCE_NODES.has(node.type) && node.source && !resolved(String(node.source.value), rel, receiptFiles))
            issue = "unresolved import at line " + line + ": " + node.source.value;
    });
    return issue;
}
