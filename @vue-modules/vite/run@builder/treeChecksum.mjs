// @DOC Content checksum of a collected build root — the source-side half of the build fingerprint.
//
// Walks the collected root (following the uplink symlinks into the module vue
// directories), hashing every file's relative path and content in sorted
// order. Contents — not mtimes — so the checksum is stable across boots even
// though the root is recreated every boot. Excludes dotfiles, node_modules and
// the per-build vite-config.json (an output of the build step, not an input).
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

const EXCLUDED = new Set(["node_modules", "vite-config.json"]);

async function walk(dir, files) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
        if (entry.name.startsWith(".")) continue;
        if (EXCLUDED.has(entry.name)) continue;
        const full = path.join(dir, entry.name);
        let stat;
        try {
            stat = await fs.stat(full); // follows symlinks
        } catch {
            continue; // dangling symlink — nothing to hash
        }
        if (stat.isDirectory()) await walk(full, files);
        else if (stat.isFile()) files.push(full);
    }
}

export default async function ({ root }) {
    const files = [];
    await walk(root, files);
    files.sort((a, b) => a.localeCompare(b));
    const hash = createHash("sha256");
    for (const file of files) {
        hash.update(path.relative(root, file));
        hash.update("\0");
        hash.update(await fs.readFile(file));
        hash.update("\0");
    }
    return { checksum: hash.digest("hex"), files: files.length };
}
