// @DOC Returns a removal's moved-aside files to their address without ever replacing a file that exists, and marks what cannot go back as preserved.
/* @DOC
The primitive behind document-files-removal.mjs: `link` + `unlink` on one filesystem, `copyFile` with
`COPYFILE_EXCL` across devices (EXDEV); EEXIST, from a destination present before or installed
concurrently, is a refusal that leaves both files. A check-then-rename would replace a destination a
writer installed between the check and the rename (upload writers install by rename).
*/
import fs from "node:fs/promises";
import path from "node:path";
import { inspect, writeDurable, readJson, realDirectory } from "./document-files.mjs";

export async function preserveDetached(tombstone, detail = {}) {
    await writeDurable(path.join(tombstone, "preserved.json"), { at: new Date().toISOString(), ...detail }).catch((e) => (e.code === "EEXIST" ? null : Promise.reject(e)));
}

// Installs one file without ever replacing an existing destination. false: refused, both files kept.
async function install(source, target, { link, notice, collisions }) {
    try {
        await link(source, target);
    } catch (e) {
        if (e.code === "EEXIST") return refuse(source, target, notice, collisions);
        if (e.code !== "EXDEV") throw e;
        try {
            await fs.copyFile(source, target, fs.constants.COPYFILE_EXCL);
        } catch (c) {
            if (c.code === "EEXIST") return refuse(source, target, notice, collisions);
            // The partial copy stays: a writer may already have renamed its own file onto that name.
            throw new Error("document files: restore copy of " + source + " to " + target + " failed (" + (c.code || c.message) + "); the source is kept", { cause: c });
        }
        const stat = await fs.stat(source);
        await fs.utimes(target, stat.atime, stat.mtime);
    }
    await fs.unlink(source);
    return true;
}

function refuse(source, target, notice, collisions) {
    notice("restore refused: " + target + " exists; kept " + source);
    collisions.push(target);
    return false;
}

async function merge(source, target, context) {
    try {
        await fs.mkdir(target);
    } catch (e) {
        if (e.code !== "EEXIST") throw e;
        if ((await inspect(target)) !== "directory") return refuse(source, target, context.notice, context.collisions);
    }
    for (const entry of await fs.readdir(source, { withFileTypes: true })) {
        const from = path.join(source, entry.name);
        const to = path.join(target, entry.name);
        if (entry.isDirectory()) await merge(from, to, context);
        else if (entry.isFile()) {
            if (context.beforeInstall) await context.beforeInstall(from, to);
            await install(from, to, context);
        } else refuse(from, to, context.notice, context.collisions);
    }
    await fs.rmdir(source).catch((e) => (e.code === "ENOTEMPTY" || e.code === "EEXIST" ? null : Promise.reject(e)));
}

// Returns a tombstone's files and markers to their address; whatever collides stays and is preserved.
// `hooks.link` and `hooks.beforeInstall` exist for the restore selftest (an injected EXDEV, a concurrent install).
export async function returnDetached(tombstone, documentFiles, { hooks = {}, notice = () => {} } = {}) {
    const intent = await readJson(path.join(tombstone, "intent.json"));
    const { database, collection, id } = intent;
    const base = await fs.realpath(documentFiles);
    const context = { link: hooks.link || fs.link, beforeInstall: hooks.beforeInstall, notice, collisions: [] };
    const roots = [
        ["files", [database, collection]],
        ["removed", [".removed", database, collection]],
    ];
    // Both roots are judged before anything moves: merge would readdir through a linked root and move
    // bytes from outside the store into the live directory. Entries below a root are judged by merge.
    for (const [name] of roots) {
        const state = await inspect(path.join(tombstone, name));
        if (state === "absent" || state === "directory") continue;
        const reason = "restore refused: " + path.join(tombstone, name) + " is a " + state + ", not a directory; nothing was moved";
        notice(reason);
        await preserveDetached(tombstone, { reason });
        return { action: "refused", reason, collisions: [] };
    }
    for (const [name, segments] of roots) {
        const source = path.join(tombstone, name);
        if ((await inspect(source)) === "absent") continue;
        await merge(source, path.join(await realDirectory(base, segments, true), id), context);
    }
    // The returned bytes count as fresh for the orphan sweep's age rule, should the row go later.
    const now = new Date();
    await fs.utimes(path.join(base, database, collection, id), now, now).catch((e) => (e.code === "ENOENT" ? null : Promise.reject(e)));
    if (context.collisions.length === 0) {
        await fs.rm(path.join(tombstone, "intent.json"), { force: true });
        if (
            await fs.rmdir(tombstone).then(
                () => true,
                (e) => (e.code === "ENOTEMPTY" ? false : Promise.reject(e)),
            )
        )
            return { action: "returned", collisions: [] };
    }
    await preserveDetached(tombstone, { reason: "collision", collisions: context.collisions });
    return { action: "preserved", collisions: context.collisions };
}
