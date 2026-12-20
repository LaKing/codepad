// @DOC Which threads load a module path: the every-reader mapping behind reload-plan.mjs, derived from the tree's own wiring code.
//
// A module loads in every thread (core/module-manager.mjs, loadModuleCollection) unless a mode or a
// thread collection gates it; what narrows a PATH is who reads it. Entry files follow the module entry
// targets; a module directory is read by every file that declares it, and those declarations are the
// ones check-module-dirs.mjs derives (deriveRules: loadTargetDirectories, loadModulesFolderFunctions,
// loadFolderFunctions, folders.includes, @module-directory tags, pattern folders). A directory's thread
// set is the UNION of its readers' thread sets, every reader counted: @sensor-modules/minew/module.mjs
// reads beacon-sensors/ on every thread although two sensor-only files read it too. A reader's own
// thread set is computed by the same rules, so a loader declared in aid/module@servers.mjs makes aid/
// a servers-only directory without any table here. A Vue and a channel directory are read for one build at a time;
// reload-targeting.mjs restates their rule. The threads of the files that import a path are added (reload-importers.mjs):
// an importer holds the old code until its own thread restarts.

import fs from "node:fs";
import path from "node:path";
import { inventory } from "./check-module-names.mjs";
import { deriveRules } from "./check-module-dirs.mjs";
import { scanModuleFiles, walk } from "./reload-importers.mjs";
import { FILE_FILTERED_LOADERS, FRONTEND_DIR, appliesChannel, appliesDir, appliesFile, appliesModuleFile, frontendBuilds, loaderFileSuffix, moduleLoaded } from "./reload-targeting.mjs";

// Read by the master's discovery only (core/thread-discovery.mjs) and cached there; no thread restart reloads them.
export const MASTER_FILES = new Set(["threads.mjs", "listeners.mjs", "boilerplate.mjs"]);
// Allow-listed in check-module-dirs.allow.txt: imported by the module's own files, or never loaded at boot.
const IMPORTED_DIRS = new Set(["include", "harness"]);
const NOT_LOADED_DIRS = new Set(["tooling", "scripts", "browser-scenarios"]);
const DEPENDENCY_FILES = new Set(["package.json", "package-lock.json", "npm.sh", "dnf.sh", "install-scripts.json", "node_modules"]);
const ENTRY = /^module(?:@([^.]+))?\.mjs$/;

export function createHosting({ roots, registry, parser, readdir = fs.readdirSync }) {
    const dev = registry.dev === true;
    const names = Object.keys(registry.threads);
    const { entries: modules, failures } = inventory(roots, readdir);
    const malformed = [];
    const rules = deriveRules(parser, modules, (file) => file, failures, malformed, readdir);
    // A reader that could not be read is a reader whose threads are unknown: reload-plan.mjs turns any
    // of these into a full restart rather than a scope that might leave a hosting thread on old code.
    for (const at of malformed) failures.push("malformed @module-directory tag at " + at);
    const sourceOf = (rule) => rule.source.slice(0, rule.source.lastIndexOf(":"));
    // loadTargetDirectories(base) declares both "base" and "base@*" from one call site.
    const targeted = new Set(rules.filter((r) => r.glob.endsWith("@*")).map((r) => r.source + "\0" + r.glob.slice(0, -2)));
    const { fileReaders, importersOf } = scanModuleFiles(modules, readdir);
    const moduleThreads = (m) => names.filter((t) => moduleLoaded(m.module, m.thread, t, dev));
    const result = (threads, why, extra = {}) => ({ threads: new Set(threads), why, full: null, readers: [], ...extra });
    const full = (why) => ({ threads: new Set(), why, full: why, readers: [] });

    function locate(file) {
        for (const m of modules) {
            const dir = path.join(m.root, m.collection, m.module) + path.sep;
            if (file.startsWith(dir)) return { m, segs: file.slice(dir.length).split(path.sep) };
        }
        return null;
    }

    // Readers and footprints refer to each other (an include/ reader's threads are its module's footprint,
    // which may hold the very folder it reads), so the evaluation meets nodes still in progress. Such a node
    // answers empty: around a cycle a union adds nothing to its own root (the least fixpoint), so the ROOT's
    // result is exact. A node below it that leaned on an ANCESTOR still in progress is provisional, though,
    // and is never cached; otherwise the answer would depend on which path was asked first.
    const memo = new Map();
    const active = new Map();
    let depth = 0;
    let reach = Infinity;
    function memoized(key, compute) {
        if (memo.has(key)) return memo.get(key);
        if (active.has(key)) {
            reach = Math.min(reach, active.get(key));
            return result([], "cycle");
        }
        const mine = ++depth;
        const outer = reach;
        active.set(key, mine);
        reach = Infinity;
        let r;
        try {
            r = compute();
        } finally {
            active.delete(key);
            depth--;
        }
        const final = reach >= mine;
        if (final) memo.set(key, r);
        reach = Math.min(outer, final ? Infinity : reach);
        return r;
    }

    function threadsOfReader(file) {
        return memoized("reader\0" + file, () => {
            const found = locate(file);
            if (!found) return full("reader " + file + " is outside every module");
            // A pattern folder is declared by a patterns/ file, but registered by that module's entry files.
            if (found.segs[0] === "patterns") return entryUnion(found.m);
            return host(found.m, found.segs);
        });
    }

    function entryUnion(m) {
        const dir = path.join(m.root, m.collection, m.module);
        const threads = new Set();
        for (const file of readdir(dir).filter((f) => ENTRY.test(f))) for (const t of host(m, [file]).threads) threads.add(t);
        return result(threads, "entry files of " + m.collection + "/" + m.module);
    }

    // The union over every file of the module. Master files are not importers and are left out of an
    // include/ footprint; a bare module argument (all = true) reports them as the full restart they are.
    function footprint(m, all) {
        const key = m.collection + "/" + m.module;
        return memoized("footprint\0" + key + (all ? "\0all" : ""), () => {
            const dir = path.join(m.root, m.collection, m.module);
            const files = walk(dir, false, readdir).map((file) => path.relative(dir, file).split(path.sep));
            const union = unionOf(m, all ? files : files.filter((segs) => segs.length > 1 || !MASTER_FILES.has(segs[0])), true);
            if (union.full) return union;
            return result(union.threads, all ? "module: union of all its files" : "footprint of " + key + " (importers not resolved)");
        });
    }

    // The union over several paths of one module; a full restart anywhere is the answer. Paths whose own
    // answer is "the footprint" are skipped inside a footprint, which is what they would contribute.
    function unionOf(m, paths, inFootprint) {
        const threads = new Set();
        const readers = new Map();
        for (const segs of paths) {
            const one = host(m, segs, inFootprint);
            if (one.footprint) continue;
            if (one.full) return full(one.full);
            one.threads.forEach((t) => threads.add(t));
            for (const r of one.readers) readers.set(r.source, r);
        }
        return result(threads, "", { readers: [...readers.values()] });
    }

    function hostRaw(m, segs, inFootprint) {
        const where = m.collection + "/" + m.module;
        if (segs.length === 0) return footprint(m, true);
        const leaf = segs[segs.length - 1];
        const viaFootprint = (why) => (inFootprint ? { footprint: true, threads: new Set() } : { ...footprint(m, false), why });
        if (segs.length === 1) {
            if (MASTER_FILES.has(leaf)) return full(where + "/" + leaf + " is read by the master at boot (core/thread-discovery.mjs); a thread restart cannot reload it");
            const entry = ENTRY.exec(leaf);
            if (entry) return result(names.filter((t) => appliesModuleFile(entry[1], t, registry.threads[t], dev)), "module entry " + leaf);
            if (leaf.startsWith("ß.") && leaf.endsWith(".mjs")) return result(names, "ß.* global, loaded on every thread");
            if (leaf.endsWith(".md") || leaf.endsWith(".txt")) return result([], "documentation, not loaded at boot");
            if (DEPENDENCY_FILES.has(leaf)) return result([], "dependency manifest: install dependencies first, a restart does not");
            if (fileReaders.has(leaf)) return readUnion(fileReaders.get(leaf), () => true, "read by files.includes");
            return viaFootprint("not loaded by a loader: footprint of " + where + " (importers not resolved)");
        }
        const dir = segs[0];
        if (DEPENDENCY_FILES.has(dir)) return result([], "installed dependencies, not module source");
        if (NOT_LOADED_DIRS.has(dir)) return result([], dir + "/ is never loaded at boot");
        if (IMPORTED_DIRS.has(dir)) return viaFootprint(dir + "/: footprint of " + where + " (importers not resolved)");
        const matching = rules.filter((r) => r.test.test(dir));
        if (matching.length === 0) return full("no loader or folder registry declares " + where + "/" + dir + "/");
        // The builder collects a Vue directory whole, so a nested file has the same threads as a direct one.
        if (FRONTEND_DIR.test(dir)) {
            const read = readUnion(matching, () => true, "");
            if (read.full) return read;
            const builds = frontendBuilds(dir, registry.threads, dev);
            for (const t of names) if (builds.includes(registry.threads[t].roles?.servers?.build)) read.threads.add(t);
            return { ...read, why: "frontend of " + (builds.join(",") || "no build") + ": its builder and the threads that serve it" };
        }
        if (segs.length > 2) return viaFootprint("nested below " + dir + "/: footprint of " + where + " (importers not resolved)");
        const [base, dirSuffix] = dir.split("@");
        const filter = (rule, t) => {
            if (!appliesChannel(dir, registry.threads[t], registry.threads)) return false;
            if (!targeted.has(rule.source + "\0" + base)) return true;
            if (!appliesDir(dirSuffix, t, registry.threads[t], dev)) return false;
            return !FILE_FILTERED_LOADERS.has(base) || appliesFile(loaderFileSuffix(base, leaf), t, dev);
        };
        const why = base === "rpc" ? "rpc: routing table read by every thread whose rpc directory applies" : "read by " + matching.length + " declaration(s)";
        return readUnion(matching, filter, why);
    }

    function readUnion(readers, filter, why) {
        const threads = new Set();
        const listed = [];
        for (const reader of readers) {
            const rule = typeof reader === "string" ? { source: reader } : reader;
            const r = threadsOfReader(sourceOf(rule));
            if (r.full) return full(r.full);
            const own = [...r.threads].filter((t) => filter(rule, t));
            own.forEach((t) => threads.add(t));
            listed.push({ source: rule.source, threads: own });
        }
        return result(threads, why, { readers: listed });
    }

    // A directory argument is the union of the files in it, each mapped by its own rules, so
    // selftest@worker/ is the worker and not the module footprint. An empty one maps as a nameless file.
    function hostDirectory(m, segs, inFootprint) {
        const dir = path.join(m.root, m.collection, m.module, ...segs);
        const files = walk(dir, false, readdir).map((file) => [...segs, ...path.relative(dir, file).split(path.sep)]);
        if (files.length === 0) return hostRaw(m, [...segs, ""], inFootprint);
        const union = unionOf(m, files, inFootprint);
        return union.full ? union : { ...union, why: "directory: union of its " + files.length + " file(s)" };
    }

    function isDirectory(m, segs) {
        try {
            return fs.statSync(path.join(m.root, m.collection, m.module, ...segs)).isDirectory();
        } catch {
            return false;
        }
    }

    // The threads that load <module>/<segs...> itself: the module gate intersected with the path's readers.
    function hostAlone(m, segs, inFootprint) {
        const r = segs.length > 0 && isDirectory(m, segs) ? hostDirectory(m, segs, inFootprint) : hostRaw(m, segs, inFootprint);
        if (r.full || r.footprint) return r;
        const loaded = new Set(moduleThreads(m));
        const threads = new Set([...r.threads].filter((t) => loaded.has(t)));
        return { ...r, threads, why: loaded.size === 0 ? "module not loaded in this mode or by these threads" : r.why };
    }

    // A root file no loader reads (a helper, a script) runs where its importers run.
    function rootHelper({ segs }) {
        const [first] = segs;
        return segs.length === 1 && !ENTRY.test(first) && !MASTER_FILES.has(first) && !first.startsWith("ß.") && !fileReaders.has(first);
    }

    // …and the threads of every file that imports it, transitively. A root helper and an include/ file only pass their
    // importers on. An include/ file that no loaded file imports is reached some other way, so its footprint counts.
    function host(m, segs, inFootprint = false) {
        const r = hostAlone(m, segs, inFootprint);
        if (r.full || r.footprint || inFootprint || segs.length === 0) return r;
        const passes = (at) => rootHelper(at) || at.segs[0] === "include";
        const importers = [];
        const own = r.threads.size;
        for (const file of importersOf(path.join(m.root, m.collection, m.module, ...segs))) {
            const at = locate(file);
            if (rootHelper(at) || (passes(at) && importersOf(file).some((f) => !passes(locate(f))))) continue;
            const name = [at.m.collection, at.m.module, ...at.segs].join("/");
            const one = hostAlone(at.m, at.segs, false);
            if (one.full) return full("imported by " + name + ": " + one.full);
            one.threads.forEach((t) => r.threads.add(t));
            importers.push(name);
        }
        const more = importers.length > 1 ? " [+" + (importers.length - 1) + " more]" : "";
        return { ...r, importers, why: r.threads.size > own ? r.why + "; imported by " + importers[0] + more : r.why };
    }

    const find = (collection, module) => modules.find((m) => m.collection === collection && m.module === module);
    return { host, find, failures };
}
