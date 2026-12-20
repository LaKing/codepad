// @DOC Module definition for files - exports the composed filesEvent hook chain for file system events
// and the shared symlink-containment predicate used by both directory scanners.
import fs from "node:fs/promises";
import path from "node:path";

// Canonicalize, falling back to a lexical resolve for a root that does not exist (yet).
async function canonical(p) {
    try {
        return await fs.realpath(p);
    } catch {
        return path.resolve(p);
    }
}

// Symlink-containment predicate. Returns { realRoot, confined, isProjectRoot } — `realRoot` seeds the caller's cycle
// guard, `confined(realTarget)` answers whether a symlink may be followed.
//
// A symlinked directory is descended only when its real target stays inside a root we are already
// allowed to serve: the scanned project's own root, or ANY other registered project root. Anything
// else (host paths such as /etc, /home, an unrelated /srv directory) is registered as a leaf entry but
// never descended, so an in-root symlink cannot ingest host files. (audit 2026-07-02 #007)
//
// The cross-project allowance matches the rest of the module: every read and write handler already
// validates against `Projects.list().map(getRoot)` (see `validatePath`), and codepad has no
// per-project ACL — any authenticated user can open any project from the workspace switcher. Without
// it, every out-of-root symlinked directory renders as an EMPTY folder: on a dev box that is the whole
// framework, plus any workspace/ symlink to a sibling project.
//
// `projectRoots` may be an ARRAY or a FUNCTION returning one. Pass the function: the registered
// project set changes at runtime, and a watcher that captured an array at startup would keep refusing
// symlinks into projects discovered since — and its restart-time rescan would then retire aliases a
// manual full rescan had legitimately accepted.
//
// Lives here rather than in a loader directory: `fun/` rejects an async default outright (its contract
// is sync-and-pure) and this must hit the filesystem, while `include/` may only be imported by the
// module entrypoint. Within-module sharing goes through the module context, so it is defined in the
// entrypoint and returned below as `this.scanConfinement`.
// (@boilerplate/documentation.md — "Includes (include/) — narrow and local only")
async function scanConfinement(root, projectRoots = []) {
    const realRoot = await canonical(root);
    const allowed = [realRoot];

    const list = typeof projectRoots === "function" ? projectRoots() || [] : projectRoots;

    for (const other of list) {
        if (!other || typeof other !== "string") continue;
        const real = await canonical(other);
        if (!allowed.includes(real)) allowed.push(real);
    }

    const confined = (real) => allowed.some((base) => real === base || real.startsWith(base + path.sep));
    // Whether a canonical directory IS one of those roots — the top level that `/name` exclusion rules
    // apply to (Files.exclusion). Canonical, so a project reached through a symlink still has one.
    const isProjectRoot = (real) => allowed.includes(real);

    return { realRoot, confined, isProjectRoot };
}

export default async function () {
    const filesEvent = this.impose(ß.hooks.files);

    return {
        filesEvent,
        scanConfinement,
    };
}
