// @DOC A persona thread's source root (core/thread-persona.mjs): its validation at boot, the collections it supplies, and the deployed collection table its package imports resolve against
// Mechanism: read only when a persona launch names THREAD_ARGS.source (the vite-hmr session backend); a launch without
// one never calls into this file. Unusual inputs are refused with the path named, never supported.
import fs from "node:fs";
import path from "node:path";

const COLLECTION = /-(general|loaders|modules)$/;

// The characters a source root's real path and its collection names may use. Decision: a narrow set the resolve hook
// can join as plain strings; "#", "?", "%", spaces and the like are refused (core/import.mjs hands import() a path,
// which Node reads as a URL).
const SAFE = /^[A-Za-z0-9._@/-]+$/;

// Whether `p` is a directory (links followed). A broken or looping link is none: the module manager does not open it.
function isDir(p) {
    try {
        return fs.statSync(p).isDirectory();
    } catch {
        return false;
    }
}

// The collection directories of `dir` (symlinks followed), sorted; `@` collections are the framework's.
export function collectionsOf(dir) {
    return fs
        .readdirSync(dir)
        .filter((name) => COLLECTION.test(name) && isDir(path.join(dir, name)))
        .sort();
}

// The deployed collection table: collection directory name -> the repositories holding it, in repository order. Built
// once per source launch (core/thread-persona.mjs prepareSourced) with one listing per repository; no collection is
// opened.
export function collectionTable(repositories) {
    const table = {};
    for (const repository of repositories) for (const name of collectionsOf(repository)) (table[name] ??= []).push(repository);
    return table;
}

// True when `child` is `parent` or lies below it, compared by path components.
function within(parent, child) {
    const rel = path.relative(parent, child);
    return rel === "" || (rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel));
}

function realOrNull(p) {
    try {
        return fs.realpathSync(p);
    } catch {
        return null;
    }
}

// The first symlink (and, with `noModules`, the first node_modules) below `dir`, or null. Loaders follow directory
// links, so a link would run code from outside; a node_modules would stand in for the deployed packages.
function firstOffender(dir, noModules) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isSymbolicLink() || (noModules && entry.name === "node_modules")) return full;
        const found = entry.isDirectory() ? firstOffender(full, noModules) : null;
        if (found) return found;
    }
    return null;
}

// The completion marker of a backend source generation (@vue-modules/vite-hmr include/sourceGenerations.mjs): written
// into the folder as the last step of its staging, after this same validation passed.
export const GENERATION_MARKER = ".complete";

// Throws (through `refuse`) unless the generation folder `root` is marked and is the slot its session's `current` names.
function refuseUnpublished(root, refuse) {
    if (!fs.existsSync(path.join(root, GENERATION_MARKER))) throw refuse(`is a generation without its completion marker ${GENERATION_MARKER}: never started`, root);
    const pointer = path.join(path.dirname(root), "current");
    let named;
    try {
        named = fs.readFileSync(pointer, "utf8");
    } catch (err) {
        throw refuse(`is a generation whose session pointer ${pointer} cannot be read (${err.code ?? err.message}): never started`, root);
    }
    const names = JSON.stringify(named.slice(0, 20));
    if (named !== path.basename(root)) throw refuse(`is a generation its session pointer ${pointer} does not name (it names ${names}): never started`, root);
}

// The validated real path of a source root, or a throw naming the path. `table` is collectionTable's, built once by the
// caller. Vite's allow list is not checked here: it needs loaded modules, so the vite-hmr session checks the root
// against the list it builds for Vite (@vue-modules/vite-hmr include/prepare.mjs refuseSourceOverlap).
// Decision: the root holds exactly the deployment's application collections, each deployed in one repository, checked
// at collection level. With `generation` (the launch says the root is a staged generation) a root without
// GENERATION_MARKER is refused: an unmarked generation is half-written or failed and is never started. The vite-hmr
// staging runs this validation without `generation`, before it writes the marker.
// Decision (coordinator, audit 031): a generation is started only from the slot its session's pointer names: the file
// `current` beside the slot folders holds the slot's folder name. The marker alone is not enough, because removing it
// after a failed commit can itself fail; `current` is replaced only after a complete, validated commit.
export function prepareSource(self, source, { table, runtime, overlay, generation = false }) {
    const refuse = (why, at = source) => new Error(`persona thread "${self}": source root ${source} refused: ${at} ${why}`);
    const root = realOrNull(source);
    if (root === null) throw refuse("does not exist or cannot be resolved");
    if (!fs.statSync(root).isDirectory()) throw refuse("is not a directory");
    if (generation) refuseUnpublished(root, refuse);
    if (!SAFE.test(root)) throw refuse("may use only the characters A-Z a-z 0-9 . _ - @ /", root);
    if (typeof runtime?.temporary !== "string") throw refuse("cannot be checked: this process has no runtime paths");
    const hmr = realOrNull(path.join(runtime.temporary, "hmr")) ?? path.resolve(runtime.temporary, "hmr");
    if (within(hmr, root) || within(root, hmr)) throw refuse(`overlaps the vite-hmr session folders ${hmr}`, root);
    const own = collectionsOf(root);
    const unsafe = own.find((name) => !SAFE.test(name));
    if (unsafe) throw refuse("may use only the characters A-Z a-z 0-9 . _ - @ /", path.join(root, unsafe));
    const framework = own.filter((name) => name.startsWith("@"));
    if (framework.length) throw refuse(`holds framework collections (${framework.join(", ")}); a source root holds application collections only`, root);
    const application = Object.keys(table).filter((name) => !name.startsWith("@"));
    const missing = application.filter((name) => !own.includes(name));
    if (missing.length) throw refuse(`is incomplete: it lacks the application collections ${missing.join(", ")}`, root);
    const foreign = own.filter((name) => !application.includes(name));
    if (foreign.length) throw refuse(`holds collections the deployment does not compose (${foreign.join(", ")})`, root);
    const split = own.find((name) => table[name].length > 1);
    if (split) throw refuse(`is deployed in more than one repository (${table[split].join(", ")}); a split collection has no single deployed path`, split);
    const offender = firstOffender(root, true);
    if (offender) throw refuse("is a symlink or node_modules; a source root holds plain copies and no packages", offender);
    const link = overlay ? firstOffender(overlay, false) : null;
    if (link) throw refuse("is a symlink in the launch overlay", link);
    return root;
}

// core/module-manager.mjs loadRepositories: the collections a process loads, [{ repository, dirs }]. With a source
// root, its collections come from the root and the deployed repositories keep only the others (the `@` collections).
export function sourceRepositoryDirs(repositoryDirs, source) {
    if (!source) return repositoryDirs;
    const own = collectionsOf(source);
    return [...repositoryDirs.map(({ repository, dirs }) => ({ repository, dirs: dirs.filter((name) => !own.includes(name)) })), { repository: source, dirs: own }];
}
