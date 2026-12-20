#!/usr/bin/env node
// @DOC Framework syntax smoke check for project .mjs files (full scan, --changed, or explicit files).
//
// Decision: every file is first parsed in this process by V8's module parser (vm.SourceTextModule), and only a
// file it rejects is confirmed by `node --check`, whose output (file:line, caret, message) is what is printed.
// A child per file cost about 200 ms each, so a full scan of ~3,200 files took over ten minutes, far beyond the
// boot selftest's 180 s deadline (offline-gates.mjs runs this gate there). vm.SourceTextModule needs
// --experimental-vm-modules, so the script restarts itself with it, as other gates restart under --expose-internals.
// The verdict stays node --check's: a file fails only when node --check rejects it.
//
// Directories reached through a symlink are walked (a realpath is entered once): an uplinked checkout and
// offline-gates.mjs's framework view hold the collections as links.
//
// A full scan (no file arguments, no --changed) always prints `mjs-syntax OK (<n> .mjs files)` or
// `mjs-syntax FAILED (...)`; explicit files and --changed stay quiet on success unless --verbose (the edit hook).
//
// Exit codes: 0 clean, 1 a syntax error, 2 nothing could be vetted (unreadable source exclusions or file, a failed
// git call, a full scan that found no .mjs file).

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { spawnSync } from "node:child_process";
import { isSourceExcluded, readSourceExclusions } from "./source-exclusions.mjs";

if (typeof vm.SourceTextModule !== "function") {
    const child = spawnSync(process.execPath, ["--experimental-vm-modules", "--no-warnings", ...process.execArgv, ...process.argv.slice(1)], { stdio: "inherit" });
    process.exit(child.status ?? 2);
}

const root = process.cwd();
const args = process.argv.slice(2);
const verbose = args.includes("--verbose") || process.env.CHECK_MJS_SYNTAX_VERBOSE === "1";
const changedOnly = args.includes("--changed");
const fileArgs = args.filter((arg) => !arg.startsWith("--"));
const fullScan = fileArgs.length === 0 && !changedOnly;

// Generated or installed trees, skipped at any depth (a module's own build output included).
const ignoreDirs = new Set([".git", ".cache", "node_modules", "var", "runtime", "fox-builds"]);
// Instance data directories, skipped only at the project root: modules are named "database"
// (@database-modules/database) and "index" (@fastify-modules/index), and matching these names at
// any depth skipped those modules' code entirely.
const ignoreRootDirs = new Set(["datastore", "index", "database", "uploads"]);

function unvetted(message) {
    console.error(message);
    if (fullScan) console.log("mjs-syntax FAILED (nothing vetted)");
    process.exit(2);
}

// Trees of .mjs files that are not ES modules, declared by the project itself (source-exclusions.mjs).
const exclusions = readSourceExclusions(root);
if (exclusions.errors.length > 0) unvetted("Syntax check cannot read the project's source exclusions:\n" + exclusions.errors.join("\n"));

function isIgnored(rel) {
    const segments = rel.split("/");
    if (segments.some((segment) => segment.startsWith(".") || ignoreDirs.has(segment))) return true;
    if (ignoreRootDirs.has(segments[0])) return true;
    return isSourceExcluded(rel, exclusions.entries);
}

function walk(dir, out, seen) {
    let entries;
    try {
        const real = fs.realpathSync(dir);
        if (seen.has(real)) return;
        seen.add(real);
        entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
        return;
    }

    for (const entry of entries) {
        if (entry.name.startsWith(".")) continue;
        if (ignoreDirs.has(entry.name)) continue;
        if (dir === root && ignoreRootDirs.has(entry.name)) continue;

        const full = path.join(dir, entry.name);
        const rel = path.relative(root, full).split(path.sep).join("/");
        if (isSourceExcluded(rel, exclusions.entries)) continue;
        let stat = entry;
        if (entry.isSymbolicLink()) {
            try {
                stat = fs.statSync(full);
            } catch {
                continue;
            }
        }
        if (stat.isDirectory()) {
            walk(full, out, seen);
        } else if (stat.isFile() && entry.name.endsWith(".mjs")) {
            out.push(full);
        }
    }
}

function gitChangedFiles() {
    const found = [];
    const commands = [
        ["diff", "--name-only", "--diff-filter=d", "HEAD", "--", "*.mjs"],
        ["ls-files", "--others", "--exclude-standard", "--", "*.mjs"],
    ];
    for (const command of commands) {
        const result = spawnSync("git", command, { cwd: root, encoding: "utf8" });
        if (result.status !== 0) unvetted("git " + command.join(" ") + " failed: " + (result.stderr || "").trim());
        found.push(...result.stdout.split("\n").filter(Boolean));
    }
    return [...new Set(found)];
}

let files = [];
if (fileArgs.length > 0) {
    for (const arg of fileArgs) {
        const full = path.resolve(root, arg);
        if (!full.endsWith(".mjs")) continue;
        if (!fs.existsSync(full)) continue;
        const rel = path.relative(root, full).split(path.sep).join("/");
        if (isIgnored(rel)) continue;
        files.push(full);
    }
} else if (changedOnly) {
    files = gitChangedFiles()
        .filter((rel) => !isIgnored(rel))
        .map((rel) => path.join(root, rel))
        .filter((full) => fs.existsSync(full));
} else {
    walk(root, files, new Set());
}
files.sort();
if (fullScan && files.length === 0) unvetted("Syntax check found no .mjs file under " + root + "; nothing was vetted.");

const failures = [];
const unreadable = [];
for (const file of files) {
    let source;
    try {
        source = fs.readFileSync(file, "utf8");
    } catch (err) {
        unreadable.push(path.relative(root, file) + ": " + (err.code ?? err.message));
        continue;
    }
    try {
        new vm.SourceTextModule(source, { identifier: file });
        continue;
    } catch {
        // Rejected by the fast parse: node --check decides and supplies the diagnostic.
    }
    const result = spawnSync(process.execPath, ["--check", file], { cwd: root, encoding: "utf8" });
    if (result.status !== 0) failures.push({ file: path.relative(root, file), output: (result.stderr || result.stdout || "").trim() });
}

if (unreadable.length > 0) unvetted("Syntax check could not read " + unreadable.length + " file(s):\n" + unreadable.join("\n"));

if (failures.length > 0) {
    console.error("Syntax check failed for " + failures.length + " of " + files.length + " .mjs files.");
    for (const failure of failures) {
        console.error("\n" + failure.file);
        console.error(failure.output);
    }
    if (fullScan || verbose) console.log("mjs-syntax FAILED (" + failures.length + " of " + files.length + " .mjs files)");
    process.exit(1);
}

if (fullScan || verbose) console.log("mjs-syntax OK (" + files.length + " .mjs files)");
