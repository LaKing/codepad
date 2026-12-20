// @DOC Store managing workspaces - tracks open files, expanded folders, and file trees per workspace
// Exports: add, clone (for ephemeral), remove, read, readSome, containing, list, at (workspace accessor with open/toggle/selection methods)
import path from "node:path";
import { lstatSync } from "node:fs";
import { randomUUID } from "node:crypto";

const workspaceMap = new Map();

export default async function () {
    return Object.fromEntries(workspaceMap);
}

// Hard ceiling on the workspace map. The socket `add` op enforces its own limit, but a workspace
// is also created from the `projectLoaded` hook — which now fires at RUNTIME for every newly
// discovered project — so the bound has to live here, where every path goes through.
const MAX_WORKSPACES = 1000;

// `subdirs` is a shared Set that `getTree` walks with `.split("/")` on every read. A non-string in
// there makes every subsequent read AND broadcast throw for every collaborator — the socket
// exception is caught, but the poisoned record survives until restart. So the store validates too,
// not just the socket layer: this is the last line before shared state.
const MAX_RELATIVE_LENGTH = 1024;
const MAX_PATH_DEPTH = 64;
const MAX_SUBDIRS = 2000;

// Accepts only a normalized, workspace-relative path. Returns the normalized string, or null.
export function normalizeRelative(value) {
    if (typeof value !== "string") return null;
    if (!value || value.length > MAX_RELATIVE_LENGTH) return null;
    if (value.includes("\0")) return null;
    if (path.isAbsolute(value)) return null;

    const normalized = path.normalize(value).replace(/\/+$/, "");
    if (!normalized || normalized === "." ) return null;
    // Must stay inside the workspace.
    if (normalized === ".." || normalized.startsWith(".." + path.sep)) return null;
    if (normalized.split("/").length > MAX_PATH_DEPTH) return null;
    return normalized;
}

// The shared tile layout, in percent: `main` is the height of the editor area above the bottom
// panel (0 = full-screen bottom/terminal panel), `side` the width of the filetree beside the pad.
// Shared like activeTab, so collaborators on one workspace see the same view — and it survives a
// page reload. Overridable via config/workspace-layout.json (see config/layout.mjs).
const DEFAULT_LAYOUT = { main: 80, side: 20 };
// Height (%) restored when opening a file while the editor pane is collapsed (`main === 0`),
// so SearchReplace / MCP / collaborator file opens never leave the editor invisible.
const REVEALED_MAIN = 80;

// Accepts only { main, side } as finite percentages. Returns a fresh, rounded object, or null.
// This lands in the record broadcast to every collaborator, so nothing else is carried through.
export function normalizeLayout(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const out = {};
    for (const key of Object.keys(DEFAULT_LAYOUT)) {
        const n = value[key];
        if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > 100) return null;
        out[key] = Math.round(n * 100) / 100;
    }
    return out;
}

export function defaultLayout() {
    return normalizeLayout(this?.config?.layout) || { ...DEFAULT_LAYOUT };
}

export function add(name, { project, overwrite = true }) {
    const root = this.Projects.getRoot(project);
    // Never store a workspace with an undefined root — a poisoned entry makes read() throw
    // in path.relative(undefined, …) and takes down the shared thread. (audit 2026-07-02 #009)
    if (!root) return false;
    // Refuse to clobber existing shared state. A project discovered at runtime is named by the
    // filesystem, so it can collide with a workspace a user already created and is sitting in —
    // silently resetting their open pad and expanded folders out from under them.
    if (workspaceMap.has(name) && !overwrite) return false;
    if (!workspaceMap.has(name) && workspaceMap.size >= MAX_WORKSPACES) return false;
    // pad is a relative path to the workspace's root,
    // activeTab is the shared bottom-panel selection ("logs" or a "<workspace>:term:N" id),
    // layout the shared tile sizes (from config/workspace-layout.json, fallback DEFAULT_LAYOUT).
    workspaceMap.set(name, { name, project, root, pad: null, line: null, subdirs: new Set(), activeTab: "logs", layout: defaultLayout.call(this) });
    return true;
}

export function clone(name) {
    // Same capacity primitive as add(): `opendir` reaches this without going through the socket
    // `add` op, so a raw clone loop could otherwise grow the map past the cap unchecked.
    if (!workspaceMap.has(name)) return null;
    if (workspaceMap.size >= MAX_WORKSPACES) return null;
    const cloned = ß.clone(workspaceMap.get(name));
    // A millisecond timestamp collides under concurrent clones — two callers would overwrite each
    // other and be handed the same URL. A random suffix cannot.
    const newname = name + "-" + randomUUID().slice(0, 8);
    // activeTab is NOT cloneable: terminal sessions are workspace-scoped ("<workspace>:term:N"),
    // so the source's selection names a session the clone can never see — it would open on a
    // blank bottom panel. Start the clone on the logs pane.
    workspaceMap.set(newname, { ephemeral: true, ...cloned, name: newname, activeTab: "logs" });
    return newname;
}

export function remove(name) {
    workspaceMap.delete(name);
}

export function read() {
    const entries = Array.from(workspaceMap.entries()).map(([workspace, details]) => {
        const { tree } = this.Files.getTree(details); // Synchronous
        return [workspace, { ...details, tree }];
    });

    return Object.fromEntries(entries);
}

// The subset of read() for the named workspaces only — what the file-event broadcast sends, so a
// change in one project does not rebuild every workspace's tree. Unknown names are skipped (a
// workspace removed between the event and the debounced flush).
export function readSome(names) {
    const out = {};
    for (const name of names) {
        const details = workspaceMap.get(name);
        if (!details) continue;
        const { tree } = this.Files.getTree(details);
        out[name] = { ...details, tree };
    }
    return out;
}

// Names of every workspace whose root contains `absolutePath` (the root itself included). Roots
// are compared on a path boundary so /srv/app does not claim /srv/app-old/x.
export function containing(absolutePath) {
    const out = [];
    if (typeof absolutePath !== "string" || !absolutePath) return out;
    for (const [name, ws] of workspaceMap) {
        if (!ws.root) continue;
        if (absolutePath === ws.root || absolutePath.startsWith(ws.root + path.sep)) out.push(name);
    }
    return out;
}

export function list() {
    return Array.from(workspaceMap.keys());
}

function getSubPaths(arg) {
    const parts = arg.split("/").filter(e => e.length > 0);
    return parts.map((_, index) => parts.slice(0, index + 1).join("/"));
}

export function dropPad(absolutePath) {
    for (const [name, ws] of workspaceMap) {
        if (ws.pad && path.join(ws.root, ws.pad) === absolutePath) {
            ws.pad = null;
            ws.line = null;
        }
        // The selection is separate state from the pad and drives the file dialog's operations, so a
        // deleted file left selected stays available to rename/delete/paste. It can also be selected
        // without ever having been opened, hence the independent check.
        const selected = ws.selection?.file || ws.selection?.folder;
        if (selected && path.join(ws.root, selected) === absolutePath) ws.selection = undefined;
    }
}

// A directory vanished server-side (inotify DELETE,ISDIR or MOVED_FROM,ISDIR). Forget it — and
// everything under it — in every workspace that had it expanded, and close a pad that lived
// inside it. Without this the dead path stays in `subdirs` forever and every read() keeps trying
// to expand a folder that no longer exists.
export function dropSubdir(absolutePath) {
    for (const [, ws] of workspaceMap) {
        const relative = path.relative(ws.root, absolutePath);
        // Outside this workspace's root (relative escapes upward, or is absolute). Test the ".."
        // on a path BOUNDARY — a bare startsWith("..") also rejects legitimate children like
        // "..cache" or "..config", which would then never be pruned.
        if (!relative || path.isAbsolute(relative)) continue;
        if (relative === ".." || relative.startsWith(".." + path.sep)) continue;

        ws.subdirs.delete(relative);
        for (const sub of Array.from(ws.subdirs)) if (sub.startsWith(relative + "/")) ws.subdirs.delete(sub);

        if (ws.pad && (ws.pad === relative || ws.pad.startsWith(relative + "/"))) {
            ws.pad = null;
            ws.line = null;
        }
        // The selection drives the file dialog's operations; leaving it on a deleted path lets the
        // dialog keep offering rename/delete/paste against something that is gone.
        const selected = ws.selection?.file || ws.selection?.folder;
        if (selected && (selected === relative || selected.startsWith(relative + "/"))) ws.selection = undefined;
    }
}

// Explicit absence only. existsSync() answers false for EACCES, EIO and every other error, so a
// permission blip or a transient mount failure would read as "the file is gone" and silently close
// someone's pad. Only ENOENT/ENOTDIR are authoritative.
function definitelyAbsent(p) {
    try {
        lstatSync(p);
        return false;
    } catch (err) {
        return err?.code === "ENOENT" || err?.code === "ENOTDIR";
    }
}

// Full-refresh companion: after a rescan has rebuilt the registry, drop every expanded path that
// no longer resolves to a registered directory. The rescan alone is not enough — it fixes the
// file registry, but a workspace's `subdirs` set is independent state that would keep naming
// folders the rescan just removed. Pass a root to limit the sweep to workspaces on that root.
export function pruneSubdirs(root = null) {
    let removed = 0;
    for (const [, ws] of workspaceMap) {
        if (root && ws.root !== root) continue;
        for (const sub of Array.from(ws.subdirs)) {
            const details = this.Files.get(path.join(ws.root, sub));
            if (!details || !details.dir) {
                ws.subdirs.delete(sub);
                removed++;
            }
        }

        // The open pad needs the same treatment: if its delete event was missed (watcher restart,
        // a change made under a symlink before it was aliased) the workspace still points at a file
        // that is gone, and the next save would recreate it — pad writes create parents recursively.
        //
        // Test the DISK, not the registry. A pad can legitimately name a file the registry does not
        // hold (anything under a banned directory, or opened by absolute path via MCP), and closing
        // someone's editor because of a bookkeeping gap is worse than the staleness we are fixing.
        if (ws.pad && definitelyAbsent(path.join(ws.root, ws.pad))) {
            ws.pad = null;
            ws.line = null;
            removed++;
        }
        // Independently of the pad: a selection naming something that no longer exists keeps the
        // file dialog offering operations against it.
        const selected = ws.selection?.file || ws.selection?.folder;
        if (selected && definitelyAbsent(path.join(ws.root, selected))) ws.selection = undefined;
    }
    return removed;
}

export function at(workspace) {
    const current = workspaceMap.get(workspace);
    if (!current)
        return {
            open: () => {},
            toggle: () => {},
            read: () => {},
            project: () => {},
            root: () => {},
            setlog: () => {},
            setActiveTab: () => {},
            setLayout: () => false,
            selection: () => {},
            delete: () => {},
            relative: () => {},
            ephemeral: () => {},
        };

    return {
        open: (file, line = null) => {
            // pad is relative — and comes straight from a client, so normalize before it reaches
            // shared state. A non-string here poisons `subdirs` for every collaborator.
            const relative = normalizeRelative(file);
            if (!relative) return false;

            current.pad = relative;
            current.line = Number.isInteger(line) && line >= 0 ? line : null;
            current.selection = { file: relative };
            if (current.layout && current.layout.main <= 0) {
                current.layout = { ...current.layout, main: REVEALED_MAIN };
            }
            let folder = path.dirname(relative);
            if (folder === ".") return true;
            getSubPaths(folder).forEach((dir) => {
                if (current.subdirs.size < MAX_SUBDIRS) current.subdirs.add(dir);
            });
            return true;
        },
        toggle: (folder) => {
            const relative = normalizeRelative(folder);
            if (!relative) return false;

            if (current.subdirs.has(relative)) {
                current.selection = { folder: relative };
                current.subdirs.forEach((p) => {
                    if (p.startsWith(relative + "/")) current.subdirs.delete(p);
                });
                current.subdirs.delete(relative);
            } else {
                // Bounded: expanded folders are unique strings a client chooses, so an unbounded Set
                // is both a memory sink and quadratic work for every getTree(). Check capacity BEFORE
                // touching the selection, so a rejected toggle mutates nothing at all.
                if (current.subdirs.size >= MAX_SUBDIRS) return false;
                current.selection = { folder: relative };
                current.subdirs.add(relative);
            }
            return true;
        },
        read: () => {
            const { tree } = this.Files.getTree(current);
            return { ...current, tree };
        },
        project: () => current.project,
        root: () => current.root,
        setlog: (content) => {
            current.log = content;
        },
        setActiveTab: (tab) => {
            current.activeTab = tab;
        },
        setLayout: (layout) => {
            const normalized = normalizeLayout(layout);
            if (!normalized) return false;
            current.layout = normalized;
            return true;
        },
        selection: () => current.selection,
        delete: (folder) => {
            // Match on a path boundary: a bare startsWith would let deleting "src" also close a
            // pad at "src-old/app.mjs".
            if (current.pad === folder || (current.pad || "").startsWith(folder + "/")) {
                current.pad = null;
                current.line = null;
            }
            current.subdirs.delete(folder);
            current.subdirs.forEach((p) => {
                if (p.startsWith(folder + "/")) current.subdirs.delete(p);
            });
        },
        relative: (pad) => {
            return path.relative(current.root, pad);
        },
        ephemeral: () => {
            return current.ephemeral || false;
        },
    };
}
