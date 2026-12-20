// @DOC Document-files store layout and the guarded deletion of a document's, a collection's or a database's subtree.
//
// A document's files live at <documentFiles>/<database>/<collection>/<id>/… (the files datafield's storagePath,
// resolved by vuetiform-files include/resolveStorage), and a removed file's marker at the same address under
// .removed/. Deleting a document, a collection or a database deletes its subtree in both: deletion frees the
// space, and whatever may still be needed is archived instead. Module code reaches this as ß.DOCUMENT_FILES
// (thread.mjs); the stopped-application databases/tooling/delete-database imports it directly.
//
// The guard follows fox's session store (@fox-modules/fox/include/sessionFiles.mjs): the store base
// may be a deployment-level link and is resolved once; below it every component must be a real directory,
// since a link at <database> or <collection> would redirect the deletion out of the store; and a tree holding
// a link or a non-regular file is refused whole and kept for inspection. fs.rm alone would not follow such a
// link, but it would silently delete the planted evidence along with everything else.
import fs from "node:fs/promises";
import path from "node:path";

// Each segment must be one plain name, so a crafted id can reach neither a sibling nor a reserved
// dot-directory (.removed, .uploads).
export function documentFilesTargets(documentFiles, ...segments) {
    if (segments.length < 1 || segments.length > 3) return null;
    const plain = (segment) => typeof segment === "string" && segment !== "" && !segment.startsWith(".") && !/[/\\\0]/.test(segment);
    if (!segments.every(plain)) return null;
    const root = path.resolve(documentFiles);
    return [path.join(root, ...segments), path.join(root, ".removed", ...segments)];
}

export async function inspect(target) {
    try {
        const stat = await fs.lstat(target);
        return stat.isSymbolicLink() ? "symlink" : stat.isDirectory() ? "directory" : stat.isFile() ? "file" : "other";
    } catch (e) {
        if (e.code === "ENOENT" || e.code === "ENOTDIR") return "absent";
        throw e;
    }
}

// null, or the first link or non-regular entry in the tree; also gates a detached removal's deletion (document-files-removal.mjs).
export async function auditTree(dir) {
    for (const entry of await fs.readdir(dir)) {
        const target = path.join(dir, entry);
        const state = await inspect(target);
        if (state === "directory") {
            const nested = await auditTree(target);
            if (nested) return nested;
        } else if (state === "symlink" || state === "other") return { reason: state, path: target };
    }
    return null;
}

// Deletes one subtree below the canonical base; null when done (or nothing was there), else the refusal.
async function deleteSubtree(base, relative) {
    let current = base;
    for (const component of relative) {
        current = path.join(current, component);
        const state = await inspect(current);
        if (state === "absent") return null;
        if (state !== "directory") return { reason: state, path: current };
    }
    const refusal = await auditTree(current);
    if (refusal) return refusal;
    await fs.rm(current, { recursive: true, force: true });
    return null;
}

// Throws when the address is invalid or a subtree is refused; the refused subtree keeps every byte.
export async function deleteDocumentFiles(documentFiles, ...segments) {
    const targets = documentFilesTargets(documentFiles, ...segments);
    if (!targets) throw new Error("Invalid document-files address: " + JSON.stringify(segments));
    let base;
    try {
        base = await fs.realpath(documentFiles);
    } catch (e) {
        if (e.code === "ENOENT") return targets;
        throw e;
    }
    for (const relative of [segments, [".removed", ...segments]]) {
        const refusal = await deleteSubtree(base, relative);
        if (refusal) throw new Error("document files NOT removed: refused " + refusal.reason + " at " + refusal.path);
    }
    return targets;
}

// Shared by document-files-removal.mjs and document-files-restore.mjs.
export async function writeDurable(file, data) {
    const handle = await fs.open(file, "wx");
    try {
        await handle.writeFile(JSON.stringify(data));
        await handle.sync();
    } finally {
        await handle.close();
    }
    const directory = await fs.open(path.dirname(file), "r");
    try {
        await directory.sync();
    } finally {
        await directory.close();
    }
}

export async function readJson(file) {
    try {
        return JSON.parse(await fs.readFile(file, "utf8"));
    } catch (e) {
        if (e.code === "ENOENT") return null;
        throw e;
    }
}

// Every component below the canonical base must be a real directory, as in deleteDocumentFiles: a link
// at <db> or <coll> would carry the move out of the store. null when a component is absent and not created.
export async function realDirectory(base, segments, create) {
    let current = base;
    for (const segment of segments) {
        current = path.join(current, segment);
        let state = await inspect(current);
        if (state === "absent" && create) {
            await fs.mkdir(current).catch((e) => (e.code === "EEXIST" ? null : Promise.reject(e)));
            state = await inspect(current);
        }
        if (state === "absent") return null;
        if (state !== "directory") throw new Error("document files: refused " + state + " at " + current);
    }
    return current;
}
