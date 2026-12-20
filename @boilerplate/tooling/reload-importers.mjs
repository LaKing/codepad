// @DOC The module files of a tree as reload-hosting.mjs reads them: which file reads a root file through files.includes, and which files import a file by a relative path.
//
// The directory a file stands in says which threads load it, yet any other file of the module can import it too:
// @login-modules/logins/module.mjs runs on every thread and imports run@login/verifyPassword.mjs. Without its importers
// such a file would be restarted on one thread and stay old on the others.
// The specifiers come from the text, not from the parser, so a literal import() counts, and one quoted in a comment
// only adds a thread. An import path computed at run time is not seen.
import fs from "node:fs";
import path from "node:path";

const FILES_INCLUDES = /\bfiles\.includes\(\s*["']([^"']+)["']\s*\)/g;
const SPECIFIER = /\b(?:from|import|new URL)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g;
// Tests, harnesses and tooling import module files too, but run outside the threads' live traffic.
const OUTSIDE = /^(selftest(@.*)?|harness|tooling|scripts|browser-scenarios)$/;

export function walk(dir, skipSelftest, readdir = fs.readdirSync, out = []) {
    let children;
    try {
        children = readdir(dir, { withFileTypes: true });
    } catch {
        return out;
    }
    for (const child of children) {
        if (child.name === "node_modules" || child.name.startsWith(".")) continue;
        if (skipSelftest && /^selftest(?:@|$)/.test(child.name)) continue;
        const full = path.join(dir, child.name);
        let directory = child.isDirectory();
        if (child.isSymbolicLink()) {
            try {
                directory = fs.statSync(full).isDirectory();
            } catch {
                continue;
            }
        }
        if (directory) walk(full, skipSelftest, readdir, out);
        else out.push(full);
    }
    return out;
}

// { fileReaders, importersOf }: fileReaders maps a root file name to the "<file>:<line>" of its files.includes readers;
// importersOf(file) gives every file that reaches it through relative imports, the nearest first.
export function scanModuleFiles(modules, readdir) {
    const fileReaders = new Map();
    const importedBy = new Map();
    const push = (map, key, value) => map.set(key, [...(map.get(key) ?? []), value]);
    for (const m of modules) {
        const dir = path.join(m.root, m.collection, m.module);
        for (const file of walk(dir, true, readdir).filter((f) => /\.(mjs|js|vue)$/.test(f))) {
            const text = fs.readFileSync(file, "utf8");
            if (file.endsWith(".mjs")) {
                text.split("\n").forEach((line, index) => {
                    for (const [, name] of line.matchAll(FILES_INCLUDES)) push(fileReaders, name, file + ":" + (index + 1));
                });
            }
            const folders = path.relative(dir, file).split(path.sep).slice(0, -1);
            if (folders.some((name) => OUTSIDE.test(name))) continue;
            for (const [, spec] of text.matchAll(SPECIFIER)) push(importedBy, path.resolve(path.dirname(file), spec), file);
        }
    }
    function importersOf(start) {
        const seen = new Set([start]);
        for (const file of seen) for (const importer of importedBy.get(file) ?? []) seen.add(importer);
        seen.delete(start);
        return [...seen];
    }
    return { fileReaders, importersOf };
}
