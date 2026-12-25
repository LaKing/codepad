// @DOC Static code dependency and reverse-dependency graph for incremental selftest impact analysis, built on contract-inventory.mjs and contract-cache.mjs.
import fs from "node:fs";
import path from "node:path";
import { buildInventory, participant } from "./contract-inventory.mjs";
import { moduleName } from "./contract-sites.mjs";
import { codePointCompare } from "./release-receipt.mjs";

export const GRAPH_ANALYZER_VERSION = "selftest-graph/v1";

const COLLECTION = /-(general|loaders|modules)$/;
const SELFTEST_SEG = /^selftest(@.*)?$/;
const CORE_GLOBAL_PREFIXES = ["@boilerplate/core/", "@boilerplate/starter.mjs", "@boilerplate/thread.mjs", "@boilerplate-loaders/selftest/"];
const MASTER_BASENAMES = new Set(["threads.mjs", "listeners.mjs", "boilerplate.mjs"]);
// Framework core primitives on ß that every file reads; not module-owned service factories.
const CORE_GLOBALS = new Set([
    "selftest",
    "context",
    "THREAD",
    "READY",
    "DEV",
    "PROD",
    "CWD",
    "REPOSITORIES",
    "RUNTIME",
    "ModuleManager",
    "module",
    "hooks",
    "config",
    "log",
    "msg",
    "ntc",
    "err",
    "message",
    "notice",
    "error",
    "thread",
    "isArray",
    "merge",
    "EPHEMERAL_INSTANCE",
]);

export function isSelftestFile(rel) {
    const segs = rel.split("/");
    return COLLECTION.test(segs[0]) && segs.length >= 4 && SELFTEST_SEG.test(segs[2]);
}

export function isCoreOrRunnerFile(rel) {
    if (CORE_GLOBAL_PREFIXES.some((p) => rel === p || rel.startsWith(p))) return "core-or-runner";
    const segs = rel.split("/");
    if (COLLECTION.test(segs[0]) && segs.length === 3 && MASTER_BASENAMES.has(segs[2])) return "master-thread-definition";
    if (segs[0] === "@boilerplate-loaders" && segs.length >= 2) return "framework-loader";
    return null;
}

export function moduleOfFile(rel) {
    const segs = rel.split("/");
    if (!COLLECTION.test(segs[0]) || segs.length < 2) return null;
    return { collection: segs[0], folder: segs[1], module: moduleName(segs[1]) };
}

function addReverseEdge(reverse, target, from, kind) {
    let list = reverse.get(target);
    if (!list) {
        list = [];
        reverse.set(target, list);
    }
    if (!list.some((e) => e.from === from && e.kind === kind)) list.push({ from, kind });
}

export function normalizeImportTarget(fromFile, spec, files) {
    if (!/^\.\.?\//.test(spec)) return null;
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), spec));
    if (files.has(base)) return base;
    for (const ext of [".mjs", ".js", ".vue", ".json"]) {
        if (files.has(base + ext)) return base + ext;
    }
    return base;
}

// Builds the reverse dependency graph over `root` reusing `contract-inventory.mjs` + `contract-cache.mjs`.
// `reverse.get(providerFile)` lists `{ from: consumerFile, kind }` edges so BFS from changed files finds all consumers.
export function buildCodeGraph({ root, parser, registry = null, cacheFile = null, writeCache = false, readdir = fs.readdirSync, hosting = undefined }) {
    const inv = buildInventory({ root, parser, registry, cacheFile, writeCache, readdir, hosting });
    const reverse = new Map();
    const forward = new Map();
    const moduleFiles = new Map(); // moduleName -> Set<rel>
    const moduleEntries = new Map(); // moduleName -> Set<rel>
    const openEdges = []; // { file, scope, reason, line }
    const unresolvedSites = []; // { file, kind, reason, line }

    const link = (consumer, provider, kind) => {
        if (!consumer || !provider || consumer === provider) return;
        addReverseEdge(reverse, provider, consumer, kind);
        let fset = forward.get(consumer);
        if (!fset) {
            fset = [];
            forward.set(consumer, fset);
        }
        if (!fset.some((e) => e.to === provider && e.kind === kind)) fset.push({ to: provider, kind });
    };

    // Index module membership and entry files by normalized module name.
    for (const rel of inv.files) {
        const mod = moduleOfFile(rel);
        if (!mod) continue;
        if (!moduleFiles.has(mod.module)) moduleFiles.set(mod.module, new Set());
        moduleFiles.get(mod.module).add(rel);
    }
    for (const [colMod, list] of inv.index.entries) {
        const mod = moduleName(colMod.split("/")[1]);
        if (!moduleEntries.has(mod)) moduleEntries.set(mod, new Set());
        for (const f of list) moduleEntries.get(mod).add(f);
    }

    // Index contract sites by contract id across BOTH participant and selftest files.
    // Open/dynamic edges and unresolved sites from non-participant files (tests, harnesses, browser-scenarios)
    // never define runtime cross-module wiring.
    const sitesById = new Map();
    for (const [rel, found] of inv.info) {
        for (const site of found.sites ?? []) {
            let list = sitesById.get(site.id);
            if (!list) {
                list = [];
                sitesById.set(site.id, list);
            }
            list.push(site);
        }
        if (participant(rel)) {
            for (const u of found.unresolved ?? []) unresolvedSites.push(u);
            for (const o of found.open ?? []) openEdges.push(o);
        }
    }

    // Build file-level reverse edges from every parsed file (including selftest/ files).
    for (const [rel, found] of inv.info) {
        // 1. Static and literal-dynamic relative imports, and the dynamic ones that data-access.mjs reads from a constant.
        for (const spec of [...(found.imports ?? []), ...(found.dynamic ?? []), ...(found.dataAccess?.imports ?? [])]) {
            const target = normalizeImportTarget(rel, spec, inv.files);
            if (target) link(rel, target, "import");
        }
        // 2. Module wiring (`this.fun/run/store/commands`, `this.ingress(ß.module.M).fun/run/store/commands`, `getModuleContext/Exports`).
        for (const w of found.wiring ?? []) {
            const targets = inv.index.wired.get(w.module + "\0" + w.kind + "\0" + w.name) ?? [];
            for (const target of targets) link(rel, target, "wiring:" + w.module + "." + w.kind + "." + w.name);
            for (const entry of moduleEntries.get(w.module) ?? []) link(rel, entry, "ingress:" + w.module);
        }
        // 3. Explicit module context/exports lookups.
        for (const mod of found.modules ?? []) {
            for (const entry of moduleEntries.get(mod) ?? []) link(rel, entry, "module-lookup:" + mod);
        }
        // 4. Service factories (`ß.<name>` -> `ß.<name>.mjs` publisher, falling back to participant assigner only when no publisher exists, matching format-sources.mjs).
        for (const g of found.globals ?? []) {
            if (CORE_GLOBALS.has(g)) continue;
            const pubs = (inv.index.publishers.get(g) ?? []).filter(participant);
            if (pubs.length > 0) {
                for (const pub of pubs) link(rel, pub, "factory:ß." + g);
            } else {
                for (const asg of (inv.index.assigners.get(g) ?? []).filter(participant)) link(rel, asg, "global-assign:ß." + g);
            }
        }
        // 5. Hook invocations (`this.hooks.<name>` / `ß.hooks.<name>` -> `hooks/<name>.*.mjs` handlers).
        for (const h of found.hooks ?? []) {
            for (const handler of inv.index.hookFiles.get(h) ?? []) link(rel, handler, "hook:" + h);
        }
        // 6. Folder loaders (`loadModulesFolderFunctions(dir)` -> `<any>/<dir>/*`).
        for (const dir of found.folders ?? []) {
            for (const target of inv.index.folderFiles.get(dir) ?? []) link(rel, target, "folder-loader:" + dir);
        }
    }

    // 7. Cross-thread / cross-layer contracts: RPC, IPC, ChannelIO.
    for (const [id, sites] of sitesById) {
        if (id.startsWith("rpc:")) {
            const callers = sites.filter((s) => s.side === "caller");
            const handlers = sites.filter((s) => s.side === "handler");
            for (const c of callers) for (const h of handlers) link(c.file, h.file, id);
        } else if (id.startsWith("ipc:")) {
            const emitters = sites.filter((s) => s.side === "emitter");
            const listeners = sites.filter((s) => s.side === "listener");
            for (const l of listeners) for (const e of emitters) link(l.file, e.file, id);
            for (const e of emitters) for (const l of listeners) link(e.file, l.file, id);
        } else if (id.startsWith("channel:")) {
            const clients = sites.filter((s) => s.side === "client");
            const servers = sites.filter((s) => s.side === "server");
            for (const c of clients) for (const s of servers) link(c.file, s.file, id);
        }
    }

    // Sort adjacency lists for deterministic shortest-path traversal.
    for (const list of reverse.values()) list.sort((a, b) => codePointCompare(a.from + "\0" + a.kind, b.from + "\0" + b.kind));

    // Thread hosting lookup for any logical path (null when hosting is unavailable or unbounded).
    function threadsForFile(rel) {
        if (!inv.hosting) return null;
        const segs = rel.split("/");
        if (!COLLECTION.test(segs[0]) || segs.length < 3) return null;
        const m = inv.hosting.find(segs[0], segs[1]);
        if (!m) return null;
        const r = inv.hosting.host(m, segs.slice(2));
        if (!r || r.full) return null;
        return [...r.threads].sort(codePointCompare);
    }

    return {
        analyzerVersion: GRAPH_ANALYZER_VERSION,
        root,
        inv,
        reverse,
        forward,
        moduleFiles,
        moduleEntries,
        openEdges,
        unresolvedSites,
        threadsForFile,
        failures: [...inv.failures].sort(codePointCompare),
    };
}
