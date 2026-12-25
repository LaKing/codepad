// @DOC Operation-level contract inventory of a source tree: every RPC operation, IPC event and ChannelIO channel with its sites, their closures, the transport they share and the threads that host them; also the indexes a database definition closure reads.
//
// contract-plan.mjs reads it for the quick-deploy rollout and its gate. A site's closure is what its wire contract
// depends on: the file, its static relative imports, the fun/run/store/commands entries it reaches through module wiring,
// its module's entry files (they supply this.<member>), and the ß.<name>.mjs publishers of the globals it reads,
// each followed transitively. What no rule reaches (hooks, dynamic imports, packages, run-time reads) is not
// guessed: contract-plan.mjs reports a changed file outside every closure as unattributed and counts the sites on
// its threads as possibly changed. Rules: @boilerplate/documentation/rollout-contracts.md.
// format-sources.mjs and format-static.mjs read index (hook handlers, assigners, folder files, module entries, wiring,
// publishers) for their own, narrower definition closure, and dbThreads(); format-contracts.md has its rules.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { inventory as moduleInventory } from "./check-module-names.mjs";
import { createHosting } from "./reload-hosting.mjs";
import { FRONTEND_DIR, appliesDir, frontendBuilds } from "./reload-targeting.mjs";
import { siteCache } from "./contract-cache.mjs";
import { moduleName } from "./contract-sites.mjs";

const COLLECTION = /-(general|loaders|modules)$/;
const EXCLUDED = /^(selftest(@.*)?|harness|tooling|scripts|browser-scenarios)$/;
const SOURCE = /\.(mjs|js|vue)$/;
const ENTRY = /^module(@[^.]+)?\.mjs$/;
const WIRED_DIR = /^(fun|run|store|commands)(@.*)?$/;
// What carries every contract of a kind: envelope, serialization and error semantics.
export const TRANSPORT = {
    rpc: ["@boilerplate-loaders/rpc/"],
    ipc: ["@boilerplate/core/child-process-ipc.mjs"],
    channel: ["@fastify-modules/channelio/", "@fastify-modules/socketio/"],
};
// [author of the request or event, its consumer]. The consumer is the side that must accept old authors.
export const SIDES = { rpc: ["caller", "handler"], ipc: ["emitter", "listener"], channel: ["client", "server"] };
// Core files whose sites run on the master or in every thread's core; a change there is a full restart anyway.
const CORE_DIRS = ["@boilerplate/core"];
const CORE_FILES = ["@boilerplate/starter.mjs"];

const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");
export const isCore = (rel) => rel.startsWith("@boilerplate/");
// Not a rollout participant: tests, harnesses and tooling run outside the threads' live traffic.
export const participant = (rel) =>
    !rel.endsWith(".md") &&
    (isCore(rel) ||
        !rel
            .split("/")
            .slice(2, -1)
            .some((seg) => EXCLUDED.test(seg)));

function walk(root, rel, out, readdir) {
    let children;
    try {
        children = readdir(path.join(root, rel), { withFileTypes: true });
    } catch {
        return;
    }
    for (const child of children) {
        if (child.name === "node_modules" || child.name.startsWith(".")) continue;
        const name = rel + "/" + child.name;
        const stat = child.isSymbolicLink() ? fs.statSync(path.join(root, name), { throwIfNoEntry: false }) : child;
        if (stat?.isDirectory()) walk(root, name, out, readdir);
        else if (stat?.isFile()) out.add(name);
    }
}

// The 12-hex fingerprint of a path set against a receipt's files map: what a @contract-compat from= names.
export function fingerprint(paths, files) {
    const lines = [...paths].sort().map((p) => p + " " + (files && Object.hasOwn(files, p) ? files[p].sha256 : "absent"));
    return sha256(lines.join("\n")).slice(0, 12);
}

export function buildInventory({ root, parser, registry = null, readdir = fs.readdirSync, cacheFile, writeCache = false, hosting }) {
    const cache = siteCache(parser, cacheFile, writeCache);
    const files = new Set();
    const { entries: modules, failures } = moduleInventory([root], readdir);
    for (const m of modules) walk(root, m.collection + "/" + m.module, files, readdir);
    for (const dir of CORE_DIRS) walk(root, dir, files, readdir);
    for (const file of CORE_FILES) if (fs.statSync(path.join(root, file), { throwIfNoEntry: false })?.isFile()) files.add(file);
    const info = new Map();
    const entries = new Map();
    const wired = new Map();
    const publishers = new Map();
    const hookFiles = new Map();
    const folderFiles = new Map();
    const push = (map, key, value) => map.set(key, [...(map.get(key) ?? []), value]);
    for (const rel of files) {
        const segs = rel.split("/");
        if (COLLECTION.test(segs[0]) && segs.length === 3 && ENTRY.test(segs[2])) push(entries, segs[0] + "/" + segs[1], rel);
        if (COLLECTION.test(segs[0]) && segs.length === 3 && /^ß\..+\.mjs$/.test(segs[2])) push(publishers, segs[2].slice(2, -4), rel);
        if (COLLECTION.test(segs[0]) && segs.length === 4 && WIRED_DIR.test(segs[2]) && segs[3].endsWith(".mjs"))
            push(wired, moduleName(segs[1]) + "\0" + segs[2].split("@")[0] + "\0" + segs[3].split(".")[0].split("@")[0], rel);
        // A hook handler is hooks[@sfx]/<name>.<anything>.mjs (v4-devel §009); a folder loader reaches <module>/<folder>[@sfx]/.
        if (COLLECTION.test(segs[0]) && segs.length >= 4) push(folderFiles, segs[2].split("@")[0], rel);
        if (COLLECTION.test(segs[0]) && segs.length === 4 && /^hooks(@.*)?$/.test(segs[2]) && segs[3].endsWith(".mjs")) push(hookFiles, segs[3].split(".")[0], rel);
        if (!SOURCE.test(rel)) continue;
        try {
            info.set(rel, cache.scan(rel, fs.readFileSync(path.join(root, rel), "utf8")));
        } catch (error) {
            failures.push("could not read " + rel + ": " + error.message);
        }
    }
    cache.save();
    const contracts = new Map();
    const unresolved = [];
    const compat = [];
    const external = [];
    for (const [rel, found] of info) {
        compat.push(...found.compat);
        external.push(...found.external);
        if (!participant(rel)) continue;
        unresolved.push(...found.unresolved);
        for (const site of found.sites) {
            if (!contracts.has(site.id)) contracts.set(site.id, { id: site.id, kind: site.kind, sites: [] });
            contracts.get(site.id).sites.push(site);
        }
    }
    const closures = new Map();
    function closure(start) {
        if (closures.has(start)) return closures.get(start);
        const seen = new Set();
        const queue = [start];
        while (queue.length > 0) {
            const file = queue.pop();
            if (seen.has(file) || !files.has(file)) continue;
            seen.add(file);
            const segs = file.split("/");
            if (COLLECTION.test(segs[0])) queue.push(...(entries.get(segs[0] + "/" + segs[1]) ?? []));
            const found = info.get(file);
            if (!found) continue;
            for (const spec of found.imports) if (/^\.\.?\//.test(spec)) queue.push(path.posix.normalize(path.posix.join(path.posix.dirname(file), spec)));
            for (const w of found.wiring) queue.push(...(wired.get(w.module + "\0" + w.kind + "\0" + w.name) ?? []));
            for (const name of found.globals) queue.push(...(publishers.get(name) ?? []));
        }
        closures.set(start, seen);
        return seen;
    }
    const transport = (kind) =>
        [...files].filter((f) => TRANSPORT[kind].some((p) => f.startsWith(p)) && participant(f) && !f.endsWith(".md")).concat(kind === "ipc" ? TRANSPORT.ipc : []);

    // Frontend builds: a thread whose servers role names a build serves it; a thread with the builder role builds it.
    const threads = registry?.threads ?? {};
    const builds = new Map();
    for (const [t, def] of Object.entries(threads)) if (def?.roles?.servers?.build) push(builds, def.roles.servers.build, t);
    const builders = Object.keys(threads).filter((t) => threads[t]?.roles?.builder !== undefined);
    // The builds a module directory feeds; a directory outside the frontend counts for every build.
    const buildsOf = (dir) => (FRONTEND_DIR.test(dir) ? frontendBuilds(dir, threads, registry?.dev === true) : [...builds.keys()]);
    if (registry) hosting ??= createHosting({ roots: [root], registry, parser, readdir });
    if (hosting) failures.push(...hosting.failures.filter((f) => !failures.includes(f)));
    // The threads that run a site: null without a registry or where the reload planner cannot say.
    function siteThreads(site) {
        if (!hosting) return null;
        if (isCore(site.file)) return ["master"];
        const segs = site.file.split("/");
        if (site.side === "client" && !site.declared) return [...new Set([...builders, ...buildsOf(segs[2]).flatMap((b) => builds.get(b))])].sort();
        const m = hosting.find(segs[0], segs[1]);
        const r = m ? hosting.host(m, segs.slice(2)) : null;
        if (!r || r.full) return null;
        // Every thread loads the rpc routing table (the planner restarts them all); the handler runs where its file suffix applies.
        const suffix = site.side === "handler" ? segs[3].split(".")[0].split("@")[1] : undefined;
        return [...r.threads].filter((t) => appliesDir(suffix, t, threads[t], registry.dev === true)).sort();
    }
    const assigners = new Map();
    const dbSites = [];
    for (const [rel, found] of info) {
        for (const name of found.assigns ?? []) push(assigners, name, rel);
        if (participant(rel)) dbSites.push(...(found.dbSites ?? []));
    }
    const index = { entries, wired, publishers, hookFiles, folderFiles, assigners };
    // Every possible reader and writer of any collection: the threads that host the database module. null when unknown.
    function dbThreads() {
        const m = hosting?.find("@database-modules", "database");
        const r = m ? hosting.host(m, ["module.mjs"]) : null;
        return r && !r.full && r.threads.size > 0 ? [...r.threads].sort() : null;
    }
    return { hosting, index, dbSites, dbThreads, root, files, info, contracts, unresolved, compat, external, failures, closure, transport, siteThreads, buildsOf, builds, builders };
}
