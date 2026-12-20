// @DOC Syncs the skill sources into one destination (.claude/skills or .agents/skills) as marked generated copies and removes generated copies whose source vanished.
import { promises as fs } from "node:fs";
import path from "node:path";
import { refusal } from "./skillGitGuard.mjs";

const MARKER = "@generated skill-linker";

function injectMarker(text, sourceRel) {
    const closing = text.indexOf("\n---", 3);
    const lineEnd = text.indexOf("\n", closing + 1);
    const at = lineEnd === -1 ? text.length : lineEnd + 1;
    return text.slice(0, at) + `<!-- ${MARKER} | source: ${sourceRel} | edit the source, not this copy -->\n` + text.slice(at);
}

async function listFilesRecursive(dir, base = dir, found = []) {
    for (const d of await fs.readdir(dir, { withFileTypes: true })) {
        const p = path.join(dir, d.name);
        if (d.isSymbolicLink()) throw new Error("symlinks inside skills are not supported: " + p);
        if (d.isDirectory()) await listFilesRecursive(p, base, found);
        else found.push(path.relative(base, p));
    }
    return found;
}

export async function syncTarget({ cwd, target, sources, dryRun, guard }) {
    const targetRoot = path.join(cwd, target);
    const errors = [];
    // Classify existing target entries: marker present → generated (ours), absent → hand-authored.
    const existing = new Map();
    const origins = new Map();
    let targetDirents = [];
    try {
        targetDirents = await fs.readdir(targetRoot, { withFileTypes: true });
    } catch {
        /* destination does not exist yet */
    }
    for (const d of targetDirents) {
        if (!d.isDirectory()) {
            existing.set(d.name, false); // Files and symlinks are user-owned; never follow or replace them.
            continue;
        }
        let md = "";
        try {
            md = await fs.readFile(path.join(targetRoot, d.name, "SKILL.md"), "utf8");
        } catch {
            /* unreadable counts as hand-authored: never touch */
        }
        const marker = md.match(/^<!-- @generated skill-linker \| source: ([^\n|]+) \| edit the source, not this copy -->$/m);
        existing.set(d.name, !!marker);
        if (marker) origins.set(d.name, marker[1]);
    }

    const synced = [];
    const unchanged = [];
    const blocked = [];
    const removed = [];

    for (const [name, source] of sources) {
        if (existing.get(name) === false) {
            blocked.push(name);
            errors.push(`${target}/${name} is hand-authored (no marker) — blocks the generated copy from ${source.sourceRel}`);
            continue;
        }
        const targetDir = path.join(targetRoot, name);
        const desired = new Map();
        let targetFiles = [];
        try {
            for (const rel of (await listFilesRecursive(source.dir)).sort()) {
                if (rel === "SKILL.md") desired.set(rel, Buffer.from(injectMarker(source.skillmd, source.sourceRel)));
                else desired.set(rel, await fs.readFile(path.join(source.dir, rel)));
            }
            try {
                targetFiles = await listFilesRecursive(targetDir);
            } catch (error) {
                if (error.code !== "ENOENT") throw error;
            }
        } catch (error) {
            blocked.push(name);
            errors.push(`${target}/${name}: ${error.message}; existing copy preserved`);
            continue;
        }

        const refused = await refusal(guard, target, name, [...new Set([...desired.keys(), ...targetFiles])].map((rel) => path.join(target, name, rel)));
        if (refused) {
            blocked.push(name);
            errors.push(refused);
            continue;
        }

        let changed = false;
        for (const [rel, buf] of desired) {
            const targetFile = path.join(targetDir, rel);
            let current = null;
            try {
                current = await fs.readFile(targetFile);
            } catch {
                /* missing — will be written */
            }
            if (current && current.equals(buf)) continue;
            changed = true;
            if (dryRun) continue;
            await fs.mkdir(path.dirname(targetFile), { recursive: true });
            await fs.writeFile(targetFile, buf);
        }

        for (const rel of targetFiles) {
            if (desired.has(rel)) continue;
            changed = true;
            if (!dryRun) await fs.rm(path.join(targetDir, rel), { force: true });
        }

        (changed ? synced : unchanged).push(name);
    }

    // Orphan cleanup: generated entries whose module source vanished.
    for (const [name, generated] of existing) {
        if (!generated || sources.has(name)) continue;
        // Absence from this thread's valid sources is not evidence of deletion.
        const origin = origins.get(name);
        if (!origin) continue;
        try {
            await fs.lstat(path.resolve(cwd, origin));
            continue;
        } catch (error) {
            if (error.code !== "ENOENT") {
                errors.push(`${target}/${name}: cannot verify source removal`);
                continue;
            }
        }
        if (guard !== null) {
            let orphanFiles;
            try {
                orphanFiles = await listFilesRecursive(path.join(targetRoot, name));
            } catch (error) {
                errors.push(`${target}/${name}: ${error.message}; existing copy preserved`);
                continue;
            }
            const refused = await refusal(guard, target, name, orphanFiles.map((rel) => path.join(target, name, rel)));
            if (refused) {
                errors.push(refused);
                continue;
            }
        }
        removed.push(name);
        if (!dryRun) await fs.rm(path.join(targetRoot, name), { recursive: true, force: true });
    }

    return { synced, unchanged, removed, blocked, errors, dryRun };
}
