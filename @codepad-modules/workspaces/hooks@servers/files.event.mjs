// @DOC Hook to broadcast workspace updates on file events - uses trailing-edge debounce to guarantee final state delivery
// Only the workspaces whose root contains the changed path are rebuilt and sent; a change in one
// project no longer re-renders and re-broadcasts every workspace of every other project.
import path from "node:path";

let timer = null;

// Workspaces touched since the last broadcast. `everything` is set when an event carried no path we
// could attribute, in which case the flush falls back to the old full broadcast rather than guess.
let pending = new Set();
let everything = false;

// The absolute path an event is about, or null. Every filesEvent payload names a `directory`; the
// file events add a `filename`. serverSideEdit is handled by its own hook and never reaches here
// as a tree change, but it carries the same shape, so attribute it the same way.
function eventPath(event, payload) {
    if (!payload || typeof payload.directory !== "string") return null;
    return payload.filename ? path.join(payload.directory, payload.filename) : payload.directory;
}

export default async function (a = {}) {
    const event = Object.keys(a)[0];

    // Attribute the change BEFORE dropPad/dropSubdir below: those mutate the same workspaces, and the
    // ones they mutate are exactly the ones whose root contains the path, so one attribution covers
    // both the registry change and the bookkeeping.
    const changed = eventPath(event, a[event]);
    if (!changed) everything = true;
    else for (const name of this.store.Workspaces.containing(changed)) pending.add(name);

    // Drop the open pad if the file was deleted
    if (event === "deleteFile") {
        const { directory, filename } = a[event];
        this.store.Workspaces.dropPad(path.join(directory, filename));
    }

    // Same for a directory: forget it in every workspace that had it expanded. The registry entry
    // is already gone by now, so without this the workspace keeps asking for a folder that cannot
    // be resolved and the row lingers in the tree.
    if (event === "deleteDirectory") {
        const { directory } = a[event];
        this.store.Workspaces.dropSubdir(directory);
    }

    // A watcher that overflowed rebuilt its root from disk (files/include/watchQueue.mjs): the deletes it
    // dropped never arrive one by one, so forget what is gone the way a manual reload does — only after a
    // complete scan, since an incomplete one cannot tell deleted from unreadable.
    if (event === "rescanDirectory" && a[event].complete) this.store.Workspaces.pruneSubdirs(a[event].directory);

    // Clear existing timer and set new one (trailing-edge debounce)
    if (timer) clearTimeout(timer);

    timer = setTimeout(() => {
        timer = null;
        const names = pending;
        const all = everything;
        pending = new Set();
        everything = false;
        // Guard the read()/emit so a fault (e.g. a transiently bad workspace entry) can never
        // become an uncaught timer exception that crashes the shared thread. (audit #009)
        try {
            if (!ß.io) return;
            if (all) {
                ß.io.emit("workspaces:store:update", { workspaces: this.store.Workspaces.read() });
                return;
            }
            // The client merges a `workspace` map into its store without clearing it (see
            // workspaces/vue/store.mjs apply()), so sending only the affected trees is enough.
            const workspace = this.store.Workspaces.readSome(names);
            if (Object.keys(workspace).length) ß.io.emit("workspaces:store:update", { workspace });
        } catch (err) {
            đ(err);
        }
    }, 300);
}
