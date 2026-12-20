// @DOC `ß.thread.loadTargetFiles(directory)`: the code files of one wired module directory, parsed, in name order — the one listing every directory loader reads.
//
// Decision: one listing for the directory loaders (fun, run, store, hooks, rpc, aid, config), because each had
// its own copy and the copies had drifted: only some refused a dotted name or reported a collision.
//   - `.mjs` only: a README or a .json beside the code is not imported.
//   - a symlink to a file counts (the uplink deployment builds trees out of links); a dangling one does not.
//   - name order, so "which file registered first" is the kernel's statement, not the directory listing's.
//
// `<name>[@<suffix>][.<rest>].mjs`: name and targeting suffix sit in the FIRST dot segment, so
// `second@sensor.purge.mjs` is the `second` hook for the sensor thread and `a.b@admin.mjs` carries no suffix.
// `dotted` tells a loader whose names are plain identifiers (fun, run, store, aid, config) that the file has a
// `.<rest>` it would silently truncate. The caller decides what a suffix means: most ask
// ß.thread.fileSuffixApplies, rpc reads it as a thread or a role.
//
// Mechanism: core/init-threads.mjs publishes it as ß.thread.loadTargetFiles. Pure and ß-free, so a selftest's
// child process that drives a real loader under a stub ß imports it from MODULE_URL (the function carries it).
import fs from "node:fs";
import path from "node:path";

export function loadTargetFiles(directory) {
    const isFile = (entry) => {
        if (entry.isFile()) return true;
        if (!entry.isSymbolicLink()) return false;
        return fs.statSync(path.join(directory, entry.name), { throwIfNoEntry: false })?.isFile() === true;
    };
    return fs
        .readdirSync(directory, { withFileTypes: true })
        .filter((entry) => entry.name.endsWith(".mjs") && isFile(entry))
        .map((entry) => entry.name)
        .sort()
        .map((file) => {
            const [name, suffix = ""] = file.split(".")[0].split("@");
            return { file, name, suffix, dotted: file.slice(0, -4).split("@")[0].includes(".") };
        });
}

loadTargetFiles.MODULE_URL = import.meta.url;
