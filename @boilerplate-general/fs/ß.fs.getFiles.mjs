// @DOC Recursively gets all file paths in a directory, following directory symlinks without revisiting a real directory.
import fs from "node:fs/promises";
import local from "node:fs";
import { setImmediate as yieldTurn } from "node:timers/promises";
import path from "path";

// Tree-wide selftests read local source alongside other tests. A round trip through the I/O pool for
// each directory lets unrelated test work delay the walk thousands of times. Yield between short
// slices instead. Keep asynchronous I/O for ordinary callers: a single network mount read can block.
const source = { realpath: local.realpathSync.native, readdir: local.readdirSync, stat: local.statSync };

export default async function getFiles(dirPath, basePath = dirPath, { excludeDirectories = [], localSource = false } = {}) {
    if (!(await ß.fs.isDir(dirPath))) return [];
    const io = localSource === true ? source : fs;
    let slice = io === source ? performance.now() : 0;
    const visited = new Set();
    const excluded = new Set(excludeDirectories);
    const files = [];

    async function walk(currentPath) {
        if (io === source && performance.now() - slice >= 4) {
            await yieldTurn();
            slice = performance.now();
        }
        let realPath;
        try {
            realPath = await io.realpath(currentPath);
        } catch {
            return [];
        }
        if (visited.has(realPath)) return [];
        visited.add(realPath);

        let entries;
        try {
            entries = await io.readdir(currentPath, { withFileTypes: true });
        } catch {
            return [];
        }

        for (const entry of entries) {
            const fullPath = path.join(currentPath, entry.name);
            let isDirectory = entry.isDirectory();
            let isFile = entry.isFile();
            if (entry.isSymbolicLink()) {
                try {
                    const target = await io.stat(fullPath);
                    isDirectory = target.isDirectory();
                    isFile = target.isFile();
                } catch {
                    continue;
                }
            }

            if (isDirectory && !excluded.has(entry.name)) await walk(fullPath);
            else if (isFile) files.push(path.relative(basePath, fullPath));
        }
    }

    await walk(dirPath);
    return files;
}
