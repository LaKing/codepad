// @DOC Store managing the in-memory file/directory registry for all projects
// Tracks file metadata (editable, readonly, symlink, shell scripts) in a Map keyed by absolute path.
// A shell script's CODEPAD header block is AUTHORITATIVE PER READ: each successful re-extraction
// replaces the previous header set, so a deleted header line is deleted from the entry too.
// Directories matched by an exclusion rule are registered with an `excluded` flag but never indexed.
// Exports: entries Map (with a parent-directory index), exclusion, exclusionPattern, createFile, deleteFile, updateFile, attribFile, createDirectory, deleteDirectory, getTree, get, write
import fs from "node:fs/promises";
import { realpathSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { loadProjectExclusions, projectExclusion, projectExclusionPatterns } from "../include/projectExclusions.mjs";

export { loadProjectExclusions };

function hashContent(content) {
    return crypto.createHash("sha256").update(content).digest("hex");
}

// Split on ANY run of whitespace and drop empties: the previous form concatenated the configured
// string straight onto the defaults, so a custom "foo bar" produced the token "barjpg" — fusing the
// last custom entry with the first default and losing both.
const words = (...lists) =>
    lists
        .filter(Boolean)
        .join(" ")
        .split(/\s+/)
        .filter(Boolean);

const binary_extensions = words(
    ß.BINARY_EXTENSIONS,
    "jpg jpeg png gif bmp tiff svg ico mp3 wav ogg flac mp4 avi mkv mov wmv exe dll bin iso dmg pdf doc docx ppt pptx xls xlsx zip rar tar gz 7z psd ai eps indd swf fla apk ipa deb rpm msi dmg",
);
// ONE excluded-directory rule list for the whole module. The initial scan (run@servers/load.mjs), the
// inotifywait exclude pattern and the manual rescan below used to read two different env names with
// two different defaults, so a manual reload could change what the tree contained. `ß.BANNEDDIRS` is
// the documented name; `ß.BANNED_DIRECTORIES` is honoured for existing configurations. Configured
// rules are ADDED to the defaults.
//
// An excluded directory is still REGISTERED — flagged `excluded` with the rule that matched — so the
// tree shows that it exists, with its own icon. Only its content is never indexed, watched or
// expanded.
//
// Rules are gitignore-shaped. A bare name (`node_modules`) excludes a directory of that name at ANY
// depth: VCS metadata, vendor trees and tool caches are never source wherever they sit. A leading
// slash (`/runtime`) excludes it only at the TOP LEVEL of a project, judged on the CANONICAL parent
// (see `exclusion()`): instance state and data stores live at the project root, while the same names
// are legitimate source deeper down — `@database-modules/database`, `@system-modules/maildir` and
// `@installation-modules/mongodb` are framework modules. Matching every name at any depth, as the old
// list did, hid those modules from the tree entirely.
//
// runtime/ (and the retired var/) is framework output — a survey found ~14,700 runtime/ entries in the
// registry, none of them source. datastore/ (and the legacy mongodb/dump/maildir/database locations)
// holds durable data rather than source. assistant-personality/ and claude-code/ deliberately remain
// indexed because they are editable content.
const exclusionRules = words(
    ß.BANNEDDIRS || ß.BANNED_DIRECTORIES,
    ".disabled .git node_modules .cache .vscode .idea dist uploads apk migrate /var /runtime /datastore /mongodb /dump /maildir /database",
);
const excludedAnywhere = new Set();
const excludedAtTop = new Set();
for (const rule of exclusionRules) {
    const name = rule.replace(/^\/+|\/+$/g, "");
    if (!name || name.includes("/")) continue; // a rule names ONE directory, not a path
    if (rule.startsWith("/")) excludedAtTop.add(name);
    else excludedAnywhere.add(name);
}

// The rule excluding a directory called `name`, or null. `atProjectTop` means the directory's
// CANONICAL parent is a project root — the caller decides it, because only the scanner knows where a
// symlinked path really lives. Returns the rule as written so the UI can say why. `fullpath`, the
// directory as the scanner spells it, is what a project's own `.codepadignore` rules are matched on
// (include/projectExclusions.mjs).
export function exclusion(name, atProjectTop, fullpath) {
    if (excludedAnywhere.has(name)) return name;
    if (atProjectTop && excludedAtTop.has(name)) return "/" + name;
    return projectExclusion(fullpath);
}

// POSIX ERE for `inotifywait --exclude`, which reports paths spelled the way the watcher was started,
// so top-level rules are anchored on that spelling of `root`. The trailing slash is deliberate: it
// suppresses what happens INSIDE an excluded directory, while the directory's own CREATE/DELETE in its
// parent still arrives — that is what keeps the excluded entry itself current.
const ereEscape = (s) => s.replace(/[.[\]{}()*+?^$|\\]/g, "\\$&");
export function exclusionPattern(root) {
    const base = ereEscape(path.resolve(root));
    return [
        ...[...excludedAnywhere].map((name) => `/${ereEscape(name)}/`),
        ...[...excludedAtTop].map((name) => `^${base}/${ereEscape(name)}/`),
        ...projectExclusionPatterns(root),
    ].join("|");
}

// folder and file entries, with the key as absolute path, and a details object.
//
// The registry also maintains a PARENT INDEX: parent directory -> Map(fullpath -> details). getTree
// renders one expanded folder by asking for that folder's direct children; before the index it
// walked the ENTIRE registry once per expanded folder (path.dirname on every key), which at ~100k
// entries and 25 expanded folders cost seconds of synchronous CPU on every folder click, every file
// open and every debounced file-event broadcast — and blocked every other request on the thread.
// The index is kept inside the Map subclass so every existing entries.set / entries.delete call
// site (this file, the selftests, anything holding the exported `entries`) keeps it consistent
// without knowing it exists.
class IndexedEntries extends Map {
    constructor() {
        super();
        this.children = new Map();
    }
    set(key, value) {
        if (typeof key === "string") {
            if (super.has(key)) this.#unindex(key);
            const parent = path.dirname(key);
            let siblings = this.children.get(parent);
            if (!siblings) {
                siblings = new Map();
                this.children.set(parent, siblings);
            }
            siblings.set(key, value);
        }
        return super.set(key, value);
    }
    delete(key) {
        if (super.has(key)) this.#unindex(key);
        return super.delete(key);
    }
    clear() {
        this.children.clear();
        return super.clear();
    }
    #unindex(key) {
        const parent = path.dirname(key);
        const siblings = this.children.get(parent);
        if (!siblings) return;
        siblings.delete(key);
        if (siblings.size === 0) this.children.delete(parent);
    }
    // Direct children of `directory`, as [fullpath, details] pairs. Never returns undefined.
    childrenOf(directory) {
        return this.children.get(directory) || EMPTY_CHILDREN;
    }
}
const EMPTY_CHILDREN = new Map();
const entries = new IndexedEntries();

// Symlink alias registry — the mechanism that keeps a symlinked directory LIVE.
//
// `inotifywait -r` does not traverse symlinks, so nothing under a followed symlink would ever
// emit an event on the scanning project's own watcher. We do not spawn extra watchers for it:
// scanConfinement only lets us descend a symlink whose real target is inside some registered
// project, and every registered project is already watched at its own root. So the events DO
// arrive — just addressed by the target's real path. All that is missing is a translation back
// to the path the tree reaches those files through, which is what this registry provides.
//
// Shape: scanRoot -> [{ real, link, project }]. Keyed by scan root so a rescan can drop the
// previous generation wholesale instead of accumulating stale aliases.
const aliasesByRoot = new Map();

// Every filesystem event walks this registry, and each alias also multiplies the registry entries
// a scan produces. A pathological symlink farm must degrade loudly rather than silently eating CPU
// and memory, so cap it per root and say so once.
// `Number(x) || 512` accepted Infinity and negatives and could not express 0, so the "cap" was
// configurable into meaninglessness. Require a finite non-negative integer, and keep a hard ceiling
// so no configuration can turn this into unbounded amplification.
const HARD_ALIAS_CEILING = 4096;
const configuredAliasCap = Number(ß.MAX_ALIASES_PER_ROOT);
const MAX_ALIASES_PER_ROOT = Number.isInteger(configuredAliasCap) && configuredAliasCap >= 0
    ? Math.min(configuredAliasCap, HARD_ALIAS_CEILING)
    : 512;
const capReported = new Set();

export function clearAliases(root) {
    aliasesByRoot.delete(root);
    capReported.delete(root);
}

export function registerAlias({ root, real, link, project }) {
    if (!root || !real || !link) return false;
    const list = aliasesByRoot.get(root) || [];
    // A rescan re-walks the same links; do not let the list grow without bound.
    if (list.some((a) => a.real === real && a.link === link)) return false;
    if (list.length >= MAX_ALIASES_PER_ROOT) {
        if (!capReported.has(root)) {
            capReported.add(root);
            ß.ntc(`[files] alias cap ${MAX_ALIASES_PER_ROOT} reached for ${root} — further symlinked directories are registered but will not receive live updates`);
        }
        return false;
    }
    list.push({ real, link, project });
    aliasesByRoot.set(root, list);
    return true;
}

// Drop the alias for a symlink that has just been deleted or repointed, plus every registry entry
// that was only reachable through it. Without this, removing a symlink leaves its mirrored subtree
// in the tree and keeps fanning events at a path that no longer exists.
export function dropAlias({ root, link }) {
    if (!link) return 0;
    let dropped = 0;
    const removedLinks = [];

    for (const [key, list] of aliasesByRoot) {
        if (root && key !== root) continue;
        const kept = [];
        for (const a of list) {
            if (a.link === link || a.link.startsWith(link + path.sep)) {
                removedLinks.push(a.link);
                dropped++;
            } else kept.push(a);
        }
        if (kept.length) aliasesByRoot.set(key, kept);
        else aliasesByRoot.delete(key);
    }

    for (const removed of removedLinks) purgeSubtree(removed);
    if (dropped) purgeSubtree(link);
    return dropped;
}

// The mirror side of the same problem: the SYMLINK survives but its TARGET was deleted or moved
// away. That event arrives addressed to the target's parent, which is outside the alias, so fan-out
// never reaches the link and its mirrored entries would live on as a ghost folder. Retire every alias
// whose real target is (or is inside) the vanished path.
// Returns the REMOVED ALIAS RECORDS ({ link, project, root }), not a count: each removed link is a
// directory that vanished from a *different* project's tree, and the caller has to emit one
// deleteDirectory per link so Workspaces can retire the expanded paths, pad and selection underneath
// it. Naming only the real target would clear none of them.
export function dropAliasesForTarget(realTarget) {
    if (!realTarget) return [];
    const removed = [];

    // Fixed point, because removals cascade: an alias nested INSIDE a removed link is itself gone,
    // and so is anything nested inside that. One pass would leave the inner records registered and
    // their owners unnotified. Bounded by the number of aliases, which the cap already bounds.
    for (;;) {
        const gone = [];
        for (const [key, list] of aliasesByRoot) {
            const kept = [];
            for (const a of list) {
                const targetGone = a.real === realTarget || a.real.startsWith(realTarget + path.sep);
                const insideRemoved = removed.some((r) => a.link === r.link || a.link.startsWith(r.link + path.sep));
                if (targetGone || insideRemoved) {
                    purgeSubtree(a.link);
                    gone.push({ link: a.link, project: a.project, root: a.root ?? key });
                } else kept.push(a);
            }
            if (kept.length) aliasesByRoot.set(key, kept);
            else aliasesByRoot.delete(key);
        }
        if (!gone.length) break;
        removed.push(...gone);
    }
    return removed;
}

function purgeSubtree(root) {
    entries.delete(root);
    const prefix = root + path.sep;
    for (const key of entries.keys()) if (key.startsWith(prefix)) entries.delete(key);
}

// Remove every registry entry under a root. Used before a re-walk so a retry cannot retain files that
// disappeared while the project was unwatched (an additive walk only ever adds).
export function clearRoot(root) {
    if (!root) return 0;
    let removed = 0;
    const prefix = root + path.sep;
    for (const key of entries.keys())
        if (key === root || key.startsWith(prefix)) {
            entries.delete(key);
            removed++;
        }
    return removed;
}

// Translate a real (canonical) event directory into every alias directory that mirrors it.
// Returns [] for the overwhelmingly common case of a path no symlink points at.
export async function aliasDirectories(directory) {
    if (aliasesByRoot.size === 0) return [];

    // Event paths arrive spelled the way the watcher was started (e.g. "/srv/x-project/…",
    // where x-project is itself a symlink), while aliases are recorded canonically — so both
    // sides must be canonicalized before they can be compared.
    let real;
    try {
        real = await fs.realpath(directory);
    } catch {
        real = path.resolve(directory);
    }

    // Carries the OWNING root as well as the project: a mirrored event may itself create a symlink,
    // and registering that new alias under the emitting watcher's root instead of the alias owner's
    // would file it in the wrong generation — a rescan of the true owner would never retire it.
    const out = [];
    for (const [ownerRoot, list] of aliasesByRoot) {
        for (const alias of list) {
            if (real === alias.real) out.push({ directory: alias.link, project: alias.project, root: ownerRoot });
            else if (real.startsWith(alias.real + path.sep))
                out.push({
                    directory: path.join(alias.link, real.slice(alias.real.length + 1)),
                    project: alias.project,
                    root: ownerRoot,
                });
        }
    }
    return out;
}

function getSubPaths(arg) {
    const parts = arg.split("/").filter((e) => e.length > 0);
    return parts.map((_, index) => "/" + parts.slice(0, index + 1).join("/"));
}

async function realPath(fullpath) {
    try {
        return await fs.realpath(fullpath);
    } catch (error) {
        if (error.code === "ENOENT") return false;
        return null;
    }
}
// Flag a registered directory as excluded and drop anything indexed beneath it (a directory that only
// became excluded after its content was registered). Children are checked first so the common case —
// a freshly registered, empty entry — costs no registry walk.
function markExcluded(directory, entry, rule) {
    entry.excluded = rule;
    if (entries.childrenOf(directory).size === 0) return;
    const prefix = directory + path.sep;
    for (const key of entries.keys()) if (key.startsWith(prefix)) entries.delete(key);
}

async function hasWriteAccess(...a) {
    try {
        const filePath = path.join(...a);
        await fs.access(filePath, fs.constants.W_OK);
        return true; // Write access is granted
        // eslint-disable-next-line no-unused-vars, no-empty
    } catch (e) {}
    return false;
}
async function extractCodepadProperties(filePath) {
    try {
        const data = await fs.readFile(filePath, "utf8");
        const result = {};

        // Match "# CODEPAD key: value" format
        const codepadRegex = /^#\s*CODEPAD\s+(\w+):\s*(.*)$/gm;
        let match;
        while ((match = codepadRegex.exec(data)) !== null) {
            const key = match[1].trim().toLowerCase();
            const value = match[2].trim();
            result[key] = value === "true" ? true : value === "false" ? false : value;
        }

        // Match legacy "# KEY: value" format (e.g. "# ICON: mdi-server")
        const legacyRegex = /^#\s*(ICON|POPUP):\s*(.*)$/gm;
        while ((match = legacyRegex.exec(data)) !== null) {
            const key = match[1].trim().toLowerCase();
            if (result[key] === undefined) {
                const value = match[2].trim();
                result[key] = value === "true" ? true : value === "false" ? false : value;
            }
        }

        return result;
    } catch {
        return null;
    }
}

// The key set the LAST successful extraction produced, recorded on the entry itself under a Symbol
// and deliberately NON-ENUMERABLE: getTree spreads `{ ...details }` (see below) and the result is
// serialized to every client, so a plain property would ship this bookkeeping over the socket. Living
// on the entry also means it is freed with the entry — unlike a parallel Map, there is nothing to keep
// in sync with deleteFile/purgeSubtree/clearRoot.
const HEADER_KEYS = Symbol("codepadHeaderKeys");

// Never header-writable, and never purged: these describe what the path IS, not what the file says
// about itself. `# CODEPAD file: false` merely OVERWROTE o.file before — a pre-existing bug — but with
// a purge in play it would also DELETE it on the next modify, dropping the entry out of getTree
// entirely. A comment line must not be able to corrupt the registry.
const STRUCTURAL_KEYS = new Set(["file", "dir", "shell", "editable", "readonly", "realpath", "symlink", "excluded", "lastWrittenHash"]);

// Apply a parsed CODEPAD header set as THE header set of this entry: keys the previous extraction
// produced and this one did not are deleted, not left stale. `Object.assign` — what both call sites
// used before — can add and change a key but never remove one, so a header line deleted from a file
// kept its old value in the registry (and in every client's tree) until a restart.
//
// Call ONLY when `props` is non-null. extractCodepadProperties returns null on a failed read, which
// must change nothing, and {} for a readable file with no headers, which must purge — the `if (p)`
// guard at each call site is what keeps those two apart.
function applyCodepadProperties(entry, props) {
    const previous = entry[HEADER_KEYS];
    const next = new Set();

    for (const key of Object.keys(props)) {
        if (STRUCTURAL_KEYS.has(key)) continue;
        entry[key] = props[key];
        next.add(key);
    }
    if (previous) for (const key of previous) if (!next.has(key) && !STRUCTURAL_KEYS.has(key)) delete entry[key];

    // Re-record. A bare defineProperty defaults to writable:false AND configurable:false, so the
    // SECOND application to the same entry would throw "Cannot redefine property" — install once as
    // writable+configurable, then assign.
    if (Object.prototype.hasOwnProperty.call(entry, HEADER_KEYS)) entry[HEADER_KEYS] = next;
    else Object.defineProperty(entry, HEADER_KEYS, { value: next, enumerable: false, writable: true, configurable: true });
}

export default async function () {
    return { entries };
}
async function registerDirectory(...a) {
    const fullpath = path.join(...a);
    // createFile() asks for every ancestor so a newly observed nested file can repair a missing
    // tree. During an initial walk those ancestors are already registered; returning here preserves
    // the existing value while avoiding realpath + stat + access for every ancestor of every file.
    if (entries.has(fullpath)) return entries.get(fullpath);

    const o = {};
    const realpath = await realPath(fullpath);
    if (!realpath) return null;
    if (fullpath !== realpath) {
        o.realpath = realpath;
    }
    try {
        const stats = await fs.stat(realpath);
        if (stats.isDirectory()) o.dir = true;
        if (stats.isSymbolicLink()) o.symlink = true;
    } catch (err) {
        đ(err);
    }

    // Directories carry `readonly` for the same reason files do: a folder we cannot write to
    // cannot receive a new file/rename/delete, and the tree renders it with the outline icon
    // and dimmed so that is visible before the user tries. Only files set this before —
    // read-only folders were indistinguishable from writable ones.
    if (!(await hasWriteAccess(fullpath))) o.readonly = true;

    if (!entries.has(fullpath)) entries.set(fullpath, o);
    return entries.get(fullpath);
}

async function registerFile(...a) {
    const fullpath = path.join(...a);
    try {
        const stats = await fs.stat(fullpath);
        if (stats.isDirectory()) return registerDirectory(...a);
        if (!stats.isFile()) return;
    } catch {
        // might be a broken symlink, socket, etc
        return null;
    }
    if (entries.has(fullpath)) return entries.get(fullpath);

    const o = {};
    const extension = path.extname(fullpath).toLowerCase();
    if (binary_extensions.includes(extension.substring(1)) === false) o.editable = true;
    if (extension === "") o.editable = true;

    const realpath = await realPath(fullpath);
    if (!realpath) return null;
    if (fullpath !== realpath) o.realpath = realpath;

    try {
        const stats = await fs.stat(fullpath);
        const mode = stats.mode;
        const isExecutable = (mode & 0o111) !== 0; // Check if any execute bit is set
        if (stats.isSymbolicLink()) o.symlink = true;
        if (stats.isFile()) o.file = true;
        if (isExecutable && extension === ".sh") {
            const p = await extractCodepadProperties(fullpath);
            if (p) applyCodepadProperties(o, p);
            o.shell = true;
        }
    } catch (err) {
        // The file was here a moment ago — this function stat'd it successfully at the top —
        // and is gone now. That is the NORMAL outcome of watching a live filesystem: inotify
        // reports an event and by the time the handler runs the path may already have been
        // renamed away. WiredTiger does exactly that with WiredTiger.turtle.set, and every
        // editor's atomic save does it too, so đ-ing it dumped a determinator stack over
        // ordinary filesystem behaviour.
        //
        // Returning is the other half of the fix: `entries` is consulted BEFORE any re-stat
        // (see the early return above), so falling through cached a half-built entry — no
        // .file, no type — for a path that no longer exists. Usually the matching MOVED_FROM
        // or DELETE follows and evicts it, so most of these were transient rather than
        // permanent; the ones that stick are the paths no delete event ever arrives for,
        // notably a file that vanishes during the initial recursive scan, which calls
        // createFile directly rather than from an event pair. Either way a vanished file must
        // register nothing — a bogus entry is broadcast to clients for as long as it lives.
        if (err?.code === "ENOENT" || err?.code === "ENOTDIR") return null;
        đ(err);
    }

    if (!(await hasWriteAccess(fullpath))) o.readonly = true;

    entries.set(fullpath, o);
    return entries.get(fullpath);
}

// Register every ancestor of `directory` (inclusive), stopping at an excluded one: nothing beneath an
// excluded directory is indexed. This reads the flag from the registry instead of re-deriving the rule
// from the path, because a top-level rule depends on where the CANONICAL parent sits, which a lexical
// path through a symlink cannot tell — the scanner decided it once, when it registered the directory.
// Returns false when an excluded ancestor refused the path.
async function registerAncestors(directory) {
    for (const subdir of getSubPaths(directory)) {
        if (entries.get(subdir)?.excluded) return false;
        await registerDirectory(subdir);
    }
    return true;
}

//// interfaces for the loader
export async function createFile({ directory, filename }) {
    if (await registerAncestors(directory)) await registerFile(directory, filename);
}

export async function modifyFile({ directory, filename }) {
    const fullpath = path.join(directory, filename);
    const existing = entries.get(fullpath);
    if (!existing) return;

    // Re-read stats for metadata that could have changed
    try {
        const stats = await fs.stat(fullpath);
        const mode = stats.mode;
        const isExecutable = (mode & 0o111) !== 0;
        const extension = path.extname(fullpath).toLowerCase();

        // Update shell script CODEPAD properties if applicable
        if (isExecutable && extension === ".sh") {
            const p = await extractCodepadProperties(fullpath);
            if (p) applyCodepadProperties(existing, p);
            existing.shell = true;
        }

        // Update readonly status
        if (await hasWriteAccess(fullpath)) {
            delete existing.readonly;
        } else {
            existing.readonly = true;
        }
    } catch {
        void đ;
    }
}
export async function deleteFile({ directory, filename }) {
    entries.delete(path.join(directory, filename));
}
export async function updateFile({ project, directory, filename }) {
    const fullpath = path.join(directory, filename);
    let o = entries.get(fullpath);
    if (!o) return;

    // If we haven't written this file, it's definitely an external edit
    if (!o.lastWrittenHash) {
        const filesEvent = this.filesEvent;
        await filesEvent({ serverSideEdit: { project, directory, filename } });
        return;
    }

    // Read current file content and compare hash
    try {
        let content = await fs.readFile(fullpath, "utf8");
        // Normalize line endings to match what Codepad uses internally
        content = content.replace(/\r\n/g, "\n");
        const currentHash = hashContent(content);

        // If hash matches what we wrote, it's our own write - ignore
        if (currentHash === o.lastWrittenHash) return;

        // Hash differs - this is an external edit
        const filesEvent = this.filesEvent;
        await filesEvent({ serverSideEdit: { project, directory, filename } });
    } catch (err) {
        // File might have been deleted or inaccessible
        đ(err);
    }
}
export async function attribFile({ directory, filename }) {
    const o = entries.get(path.join(directory, filename));
    if (!o) return;
    if (!(await hasWriteAccess(directory, filename))) o.readonly = true;
    else delete o.readonly;
}

// `excluded` is the rule (from `exclusion()`) when the scanner decided this directory is excluded: it
// is registered and flagged, and the caller must not descend it.
export async function createDirectory({ directory, excluded = null }) {
    if (!(await registerAncestors(path.dirname(directory)))) return;
    const o = await registerDirectory(directory);
    if (o && excluded) markExcluded(directory, o, excluded);
}

export async function deleteDirectory({ directory }) {
    entries.delete(directory);
    // Drop the whole subtree, not just the folder itself. A directory delete arrives as a single
    // event — the kernel does not replay a DELETE for every descendant — so leaving the children
    // behind orphaned them in the registry, where they kept rendering under a parent that no
    // longer exists until the next full rescan.
    const prefix = directory + path.sep;
    for (const key of entries.keys()) if (key.startsWith(prefix)) entries.delete(key);
}
export async function attribDirectory({ directory }) {
    const o = entries.get(path.join(directory));
    if (!o) return;
    if (!(await hasWriteAccess(directory))) o.readonly = true;
    else delete o.readonly;
}

export function getTree({ root, subdirs = new Set() }) {
    // Never dereference a falsy root — path.relative(undefined, …) throws and, since read()
    // calls this for every workspace, one poisoned entry would crash the thread. (audit #009)
    if (!root) return { tree: {} };
    function getSubTree(subdir) {
        const dirs = new Map();
        const files = new Map();

        // Direct-child lookup through the parent index — O(children), not O(registry). The old
        // full walk (`for (const [entry] of entries) if (path.dirname(entry) === subdir)`) is what
        // made every folder click cost seconds once the registry passed ~100k entries.
        for (const [entry, details] of entries.childrenOf(subdir)) {
            const relativeEntry = path.relative(root, entry);
            if (details.dir) dirs.set(relativeEntry, { ...details });
            if (details.file) files.set(relativeEntry, { ...details });
        }

        const output = {};
        const sortedDirs = Array.from(dirs.keys()).sort();
        const sortedFiles = Array.from(files.keys()).sort();

        for (const dirPath of sortedDirs) {
            output[dirPath] = dirs.get(dirPath);
        }
        for (const filePath of sortedFiles) {
            output[filePath] = files.get(filePath);
        }

        return output;
    }

    const tree = getSubTree(root);

    const processSubdir = (subdir) => {
        const subdirParts = subdir.split("/");
        let pointer = tree;
        let currentParts = [];

        for (const part of subdirParts) {
            currentParts.push(part);
            const currentRelativePath = currentParts.join("/");
            const currentAbsolutePath = path.join(root, currentRelativePath);

            // Never fabricate a node for an expanded folder that is not in the registry. This
            // used to insert an empty `{}`, which is what made a server-side-deleted folder stick
            // in the UI forever: the entry was gone, but the workspace still listed the path in
            // `subdirs`, so every read() re-invented a node for it — one with neither `dir` nor
            // `file`, hence a nameless iconless row that no refresh could clear. If the folder is
            // really gone, it simply does not appear; `Workspaces.pruneSubdirs()` then drops the
            // dead path from `subdirs` so we stop looking for it at all.
            if (!pointer[currentRelativePath]) return;
            // An excluded directory never expands, even when a client (or an MCP toggleFolder)
            // put it in `subdirs`: its content is deliberately not in the registry, and an empty
            // open folder would read as "this directory is empty".
            if (pointer[currentRelativePath].excluded) return;

            pointer = pointer[currentRelativePath];
            if (!pointer.tree) {
                pointer.tree = getSubTree(currentAbsolutePath);
            }
            pointer = pointer.tree;
        }
    };

    for (const subdir of subdirs) {
        processSubdir(subdir);
    }
    return { tree };
}

export function get(f) {
    return entries.get(f);
}

// Resolve the canonical (symlink-dereferenced) path of the nearest EXISTING ancestor of
// `resolved`, then re-append the not-yet-existing tail. Lets validatePath confine paths whose
// leaf does not exist yet (new-file writes) while still dereferencing symlinks in the existing
// prefix. Returns null if nothing on the path exists. (audit 2026-07-02 #007)
function realExistingPath(resolved) {
    let current = resolved;
    const tail = [];
    for (;;) {
        try {
            const real = realpathSync(current);
            return tail.length ? path.join(real, ...tail.reverse()) : real;
        } catch (e) {
            if (e.code !== "ENOENT") return null;
            const parent = path.dirname(current);
            if (parent === current) return null; // reached the filesystem root, nothing exists
            tail.push(path.basename(current));
            current = parent;
        }
    }
}

// Validate that a file path resolves to within a known project root.
// Returns the resolved absolute path, or null if invalid.
// SECURITY: path.resolve is purely lexical and does NOT dereference symlinks, so an in-root
// symlink (proj/pwn -> /) would let proj/pwn/etc/shadow pass a textual startsWith(root) check.
// We therefore compare the REAL path of the target against the REAL path of each root — both
// sides canonicalized so a symlinked projects-dir ancestor (e.g. /srv/x-project -> /srv/x)
// cannot cause false rejections. (audit 2026-07-02 #007)
// `projectRoots` may be an ARRAY or a FUNCTION returning one — pass the function. Projects are
// discovered at runtime, so a caller that captured an array once (per socket, or at route
// registration) would keep rejecting files in projects registered since. Resolving per call is what
// makes runtime discovery usable from an already-open connection.
export function validatePath(filePath, projectRoots) {
    if (!filePath || typeof filePath !== "string") return null;
    const resolved = path.resolve(filePath);
    const real = realExistingPath(resolved);
    if (!real) return null;
    const rootList = typeof projectRoots === "function" ? projectRoots() || [] : projectRoots || [];
    for (const root of rootList) {
        if (!root) continue;
        let realRoot;
        try { realRoot = realpathSync(root); } catch { realRoot = path.resolve(root); }
        if (real === realRoot || real.startsWith(realRoot + path.sep)) return resolved;
    }
    return null;
}

export function write(file, content) {
    let o = entries.get(file);
    if (!o) return;
    if (o.realpath) o = entries.get(o.realpath);
    if (!o) return;
    // Store hash of content we're writing - used to detect external edits
    o.lastWrittenHash = hashContent(content);
}
export function deleted(...f) {
    // TODO remove symbolink links pointing to this file?
    entries.delete(path.join(...f));
}

const rescanLocks = new Map();

export async function rescan(root, projectRoots = [], project = null) {
    // The confinement helper is private to module@servers.mjs and reaches us on the module context;
    // capture it here because _rescan is a plain module function with no `this`.
    const scanConfinement = this.scanConfinement;

    // Serialize concurrent rescans on the same root
    while (rescanLocks.has(root)) await rescanLocks.get(root);
    let unlock;
    rescanLocks.set(root, new Promise((resolve) => { unlock = resolve; }));

    try { return await _rescan(root, projectRoots, project, scanConfinement); } finally {
        rescanLocks.delete(root);
        unlock();
    }
}

async function _rescan(root, projectRoots = [], project = null, scanConfinement) {
    // A manual rescan re-reads the project's `.codepadignore`, so an edited rule reaches the tree here.
    loadProjectExclusions(root);
    // Re-scan a directory and update the entries map
    // First, collect all existing entries under this root so we can remove stale ones
    const staleEntries = new Set();
    for (const [entry] of entries) {
        if (entry.startsWith(root + "/")) {
            staleEntries.add(entry);
        }
    }

    // Containment + cycle/depth guards (audit 2026-07-02 #007): a symlink whose real target
    // leaves every serveable root must be registered as a leaf but NOT descended, and a symlink
    // cycle must never drive runaway recursion. `scanConfinement` compares against REAL roots,
    // so a symlinked projects-dir ancestor does not defeat the check, and admits symlinks into
    // other registered projects (see that file for why that is safe and necessary).
    const { realRoot, confined, isProjectRoot } = await scanConfinement(root, projectRoots);
    const MAX_DEPTH = 64;

    // Directories this walk could not read. Any entry means the walk is INCOMPLETE and its result
    // must not be treated as authoritative about what no longer exists.
    const failures = [];

    // This scan rebuilds the root's alias set from scratch, so retire the previous generation —
    // a symlink that has since been deleted or repointed must stop receiving fanned-out events.
    // Snapshot it first: if the walk turns out to be incomplete we keep the registry's entries, and
    // aliases beneath an unreadable path must be kept with them, or their visible trees would stay
    // rendered while silently losing live fan-out.
    const previousAliases = (aliasesByRoot.get(root) || []).slice();
    clearAliases(root);

    // Cycle guard on the CURRENT DESCENT CHAIN, not a global visited set. Two sibling symlinks
    // pointing at the same directory are two legitimate places in the tree and must BOTH be walked
    // and aliased; a global set silently left the second one empty and event-less. Only a link
    // that reaches back to (or above) somewhere on its own chain can recurse forever.
    //
    // The chain holds CANONICAL (physical) paths only. Mixing display paths in meant one ancestor
    // could have two spellings under a symlinked root, so a link back to it was not recognised on
    // first encounter and a large subtree could be duplicated once before the depth cap caught it.
    // A plain subdirectory's canonical path is its canonical parent + name, so tracking it costs
    // nothing; only a symlink needs its target resolved (which we already do).
    const isCycle = (real, ancestors) => ancestors.some((a) => a === real || a.startsWith(real + path.sep));

    const readDirectory = async (directory, depth = 0, ancestors = [realRoot], canonicalDir = realRoot) => {
        if (depth > MAX_DEPTH) return;
        // Exclusion is decided per CHILD below, where the canonical parent is known.
        const atProjectTop = isProjectRoot(canonicalDir);

        let dirEntries;
        try {
            dirEntries = await fs.readdir(directory, { withFileTypes: true });
        } catch (err) {
            // A directory we could not READ is not a directory we know to be empty. Record it: the
            // stale-entry sweep below deletes everything this walk did not visit, so committing an
            // incomplete walk turns an EACCES or a transient I/O error into a mass deletion that is
            // indistinguishable from "the user deleted these files" — and then gets broadcast.
            // ENOENT/ENOTDIR are authoritative absence and do not count as failures.
            if (err?.code !== "ENOENT" && err?.code !== "ENOTDIR") failures.push(`${directory}: ${err?.code || err?.message}`);
            return;
        }

        for (const entry of dirEntries) {
            const filename = entry.name;
            const fullpath = path.resolve(path.join(directory, filename));

            try {
                if (entry.isSymbolicLink()) {
                    try {
                        const realpath = await fs.realpath(fullpath);
                        const stat = await fs.stat(realpath);
                        if (stat.isDirectory()) {
                            staleEntries.delete(fullpath);
                            entries.delete(fullpath);
                            const o = await registerDirectory(fullpath);
                            // Shown but never followed: an excluded link is neither walked nor aliased.
                            const rule = exclusion(filename, atProjectTop, fullpath);
                            if (rule) {
                                if (o) markExcluded(fullpath, o, rule);
                                continue;
                            }
                            // Follow the symlink ONLY if its real target stays within a serveable
                            // root and does not close a loop on this chain.
                            if (confined(realpath) && !isCycle(realpath, ancestors)) {
                                // Record the mirror so the target project's watcher can fan its
                                // events back to this path — nothing here is watched directly.
                                // If the cap refuses it, do not walk it either: a subtree we cannot
                                // keep current is worse than one we never showed.
                                if (registerAlias({ root, real: realpath, link: fullpath, project }))
                                    await readDirectory(fullpath, depth + 1, [...ancestors, realpath], realpath);
                            }
                        } else if (stat.isFile()) {
                            staleEntries.delete(fullpath);
                            entries.delete(fullpath);
                            await registerFile(directory, filename);
                        }
                    } catch {
                        // Broken symlink
                    }
                } else if (entry.isDirectory()) {
                    staleEntries.delete(fullpath);
                    entries.delete(fullpath);
                    const o = await registerDirectory(fullpath);
                    const rule = exclusion(filename, atProjectTop, fullpath);
                    if (rule) {
                        if (o) markExcluded(fullpath, o, rule);
                        continue;
                    }
                    // Physical child of a physical parent — no syscall needed to canonicalize.
                    const canonicalChild = path.join(canonicalDir, filename);
                    if (!isCycle(canonicalChild, ancestors))
                        await readDirectory(fullpath, depth + 1, [...ancestors, canonicalChild], canonicalChild);
                } else if (entry.isFile()) {
                    staleEntries.delete(fullpath);
                    entries.delete(fullpath);
                    await registerFile(directory, filename);
                }
            } catch {
                // Skip problematic entries
            }
        }
    };

    await readDirectory(root);

    // Only sweep when the walk was COMPLETE. On a partial scan the registry keeps what it had —
    // stale is recoverable on the next successful rescan; deleted-and-broadcast is not.
    const complete = failures.length === 0;
    if (complete) {
        for (const entry of staleEntries) {
            entries.delete(entry);
        }
    } else {
        // Restore any alias this partial walk did not re-register. The walk's own findings win; the
        // snapshot only fills the gaps left by directories it could not read.
        const current = aliasesByRoot.get(root) || [];
        for (const previous of previousAliases)
            if (!current.some((a) => a.real === previous.real && a.link === previous.link)) current.push(previous);
        if (current.length) aliasesByRoot.set(root, current);
        ß.ntc(`[files] rescan of ${root} was incomplete (${failures.length} unreadable director${failures.length === 1 ? "y" : "ies"}) — keeping existing entries and aliases: ${failures.slice(0, 3).join("; ")}`);
    }

    return { complete, errors: failures };
}
