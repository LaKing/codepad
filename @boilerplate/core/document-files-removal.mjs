// @DOC A document removal's file step: the files are moved aside before the row is deleted and the moved-aside tree is settled afterwards — deleted on proof of commit, returned to a live row, or preserved.
/* @DOC
## Document-file removal: intent, detach, outcome

`Document.remove()` (@database-modules/database/collection/document/remove.mjs) calls, in this order:
`detachDocumentFiles` writes `.removing/<db>/<coll>/<id>@<stamp>-<rand>/intent.json` (fsynced: the
row's `_gen`, `_rev` and the owner's host, pid and kernel start time) and renames `<id>` to `files/`
and `.removed/<db>/<coll>/<id>` to `removed/` inside it; then the row's `deleteOne`, qualified by
`_id`, `_rev` and `_gen`; on exactly one deleted row `recordOutcome` writes `outcome.json`, and only
then `deleteDetached` deletes the bytes. Without an outcome the tree is never deleted: it goes back to
`<id>` when a row with that `_id` exists (any generation), and is preserved (`preserved.json`, kept
until an operator decides) when none does. `settleRemoval` applies the same rule after a crash; the
worker's boot step and the `orphan-files` sweep run it (`recoverRemovals`).

The return never replaces a file that exists: `link` + `unlink` on the same filesystem, `copyFile`
with `COPYFILE_EXCL` across devices (EXDEV); EEXIST is a refusal that leaves both files, and what is
left in the tombstone is preserved. A writer that renames its own file onto a returned name afterwards
overwrites it, as it would overwrite any file of that name.
*/
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { documentFilesTargets, auditTree, inspect, writeDurable, readJson, realDirectory } from "./document-files.mjs";
import { returnDetached, preserveDetached } from "./document-files-restore.mjs";
import { processIdentity } from "./process-registry.mjs";

export const REMOVING = ".removing";
export { returnDetached, preserveDetached };
const HOST = os.hostname();

// The removing process's incarnation, so recovery takes over only from a confirmed-dead owner (the
// version lease's rule, @database-modules/database/include/versionSidecar.mjs ownerState).
export function ownerIdentity(identity = processIdentity) {
    const self = identity(process.pid);
    if (self.state !== "alive") throw new Error("document files: cannot establish this process's identity (" + (self.reason || self.state) + "); nothing was moved");
    return { host: HOST, pid: process.pid, starttime: self.starttime };
}

export function ownerState(owner, identity = processIdentity) {
    if (!owner || owner.host !== HOST || !Number.isInteger(owner.pid) || !Number.isInteger(owner.starttime)) return "unknown";
    const probe = identity(owner.pid);
    if (probe.state === "dead") return "dead";
    if (probe.state === "alive") return probe.starttime === owner.starttime ? "alive" : "dead";
    return "unknown";
}

// Moves the document's files and markers into a fresh tombstone; null when there is nothing to move.
// A refused address throws before anything moved; a failed rename returns what moved, then throws.
export async function detachDocumentFiles(documentFiles, { database, collection, id, gen = null, rev = null, owner, hooks = {} }) {
    if (!documentFilesTargets(documentFiles, database, collection, id)) throw new Error("Invalid document-files address: " + JSON.stringify([database, collection, id]));
    let base;
    try {
        base = await fs.realpath(documentFiles);
    } catch (e) {
        if (e.code === "ENOENT") return null;
        throw e;
    }
    const sources = [];
    for (const [name, segments] of [
        ["files", [database, collection]],
        ["removed", [".removed", database, collection]],
    ]) {
        const parent = await realDirectory(base, segments, false);
        if (!parent) continue;
        const state = await inspect(path.join(parent, id));
        if (state === "absent") continue;
        if (state !== "directory") throw new Error("document files: refused " + state + " at " + path.join(parent, id));
        sources.push([name, path.join(parent, id)]);
    }
    if (sources.length === 0) return null;
    const parent = await realDirectory(base, [REMOVING, database, collection], true);
    const tombstone = path.join(parent, id + "@" + Date.now().toString(36) + "-" + randomBytes(4).toString("hex"));
    await fs.mkdir(tombstone);
    await writeDurable(path.join(tombstone, "intent.json"), { database, collection, id, gen, rev, owner, startedAt: new Date().toISOString() });
    try {
        for (const [name, source] of sources) await fs.rename(source, path.join(tombstone, name)).catch((e) => (e.code === "ENOENT" ? null : Promise.reject(e)));
    } catch (e) {
        await returnDetached(tombstone, documentFiles, { hooks });
        throw e;
    }
    return tombstone;
}

export async function recordOutcome(tombstone) {
    await writeDurable(path.join(tombstone, "outcome.json"), { deleted: true, at: new Date().toISOString() });
}

// Only after recordOutcome. A tree holding a link or a non-regular file is refused whole and kept.
export async function deleteDetached(tombstone) {
    const refusal = await auditTree(tombstone);
    if (refusal) throw new Error("document files NOT removed: refused " + refusal.reason + " at " + refusal.path);
    await fs.rm(tombstone, { recursive: true, force: true });
}

// A tombstone is <base>/.removing/<db>/<coll>/<name> with every component below the canonical base a real
// directory, the guard ordinary deletion applies (document-files.mjs): a link at .removing or below would carry
// recovery out of the store. false: gone; throws on a refusal.
async function guardTombstone(documentFiles, tombstone) {
    const base = await fs.realpath(documentFiles);
    const root = tombstone.startsWith(base + path.sep) ? base : path.resolve(documentFiles);
    const relative = path.relative(root, path.resolve(tombstone)).split(path.sep);
    if (relative.length !== 4 || relative[0] !== REMOVING) throw new Error("document files: refused, not a tombstone: " + tombstone);
    return (await realDirectory(base, relative, false)) !== null;
}

// The one rule, after a crash: outcome → delete; no outcome and a row with this _id → return; none → preserve.
// A live or unknown owner's tombstone is not touched; age never decides. `apply: false` only names the
// action it would take ("delete", "return", "preserve") and changes nothing.
export async function settleRemoval(tombstone, { documentFiles, rowExists, identity = processIdentity, hooks, notice, apply = true } = {}) {
    try {
        if (!(await guardTombstone(documentFiles, tombstone))) return { action: "empty" };
    } catch (e) {
        return { action: "refused", reason: e.message };
    }
    if ((await inspect(path.join(tombstone, "preserved.json"))) === "file") return { action: "preserved" };
    const intent = await readJson(path.join(tombstone, "intent.json"));
    if (!intent) {
        // The intent is written before anything moves, so a tombstone without one holds no moved bytes.
        // Gone already (another settler finished it): nothing left to do.
        if ((await inspect(tombstone)) === "absent") return { action: "empty" };
        if (!apply) return { action: "unknown", reason: "no intent.json" };
        const removed = await fs.rmdir(tombstone).then(
            () => true,
            (e) => (e.code === "ENOTEMPTY" ? false : e.code === "ENOENT" ? true : Promise.reject(e)),
        );
        return removed ? { action: "empty" } : { action: "unknown", reason: "no intent.json" };
    }
    const owner = ownerState(intent.owner, identity);
    if (owner !== "dead") return { action: "skipped", reason: "owner " + owner, intent };
    const committed = (await inspect(path.join(tombstone, "outcome.json"))) === "file";
    if (!apply) return { action: committed ? "delete" : (await rowExists(intent)) ? "return" : "preserve", planned: true, intent };
    if (committed) {
        try {
            await deleteDetached(tombstone);
            return { action: "deleted", intent };
        } catch (e) {
            return { action: "refused", reason: e.message, intent };
        }
    }
    if (await rowExists(intent)) return { ...(await returnDetached(tombstone, documentFiles, { hooks, notice })), intent };
    await preserveDetached(tombstone, { reason: "no row with this _id and no recorded outcome" });
    return { action: "preserved", intent };
}

// Throws when .removing is not a real directory; a link or other entry below it is not listed (Dirent of a link is no directory).
export async function listTombstones(documentFiles) {
    const list = [];
    const level = async (dir) => (await fs.readdir(dir, { withFileTypes: true }).catch((e) => (e.code === "ENOENT" ? [] : Promise.reject(e)))).filter((d) => d.isDirectory());
    let base;
    try {
        base = await fs.realpath(documentFiles);
    } catch (e) {
        if (e.code === "ENOENT") return list;
        throw e;
    }
    const root = path.join(base, REMOVING);
    const state = await inspect(root);
    if (state === "absent") return list;
    if (state !== "directory") throw new Error("document files: refused " + state + " at " + root);
    for (const database of await level(root)) {
        for (const collection of await level(path.join(root, database.name))) {
            for (const entry of await level(path.join(root, database.name, collection.name))) list.push(path.join(root, database.name, collection.name, entry.name));
        }
    }
    return list;
}

export async function recoverRemovals(documentFiles, options) {
    const results = [];
    let tombstones;
    try {
        tombstones = await listTombstones(documentFiles);
    } catch (e) {
        return [{ tombstone: path.join(documentFiles, REMOVING), action: "refused", reason: e.message }];
    }
    for (const tombstone of tombstones) {
        try {
            results.push({ tombstone, ...(await settleRemoval(tombstone, { documentFiles, ...options })) });
        } catch (e) {
            results.push({ tombstone, action: "failed", reason: e.message });
        }
    }
    return results;
}
