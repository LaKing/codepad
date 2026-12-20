// @DOC The master's discovery pass: scans every module of every collection for threads.mjs (thread definitions), listeners.mjs (ports of listeners that are not threads) and boilerplate.mjs (initial ß values), and validates the thread dependency graph.
/* @DOC
## Thread discovery

Runs in the master before anything is forked (`starter.mjs`), where no `ß` exists: a `threads.mjs`, `listeners.mjs`
or `boilerplate.mjs` default export receives what it needs as its argument. Each thread imports the `threads.mjs`
files again for its own registry (`core/init-threads.mjs`), so such a file must give the same answer in both places.

A change to one of these three files is read by the master at boot only: a thread restart cannot reload it
(`tooling/reload-hosting.mjs`).
*/
import fs from "node:fs";
import path from "node:path";
import importFile from "./import.mjs";
import { resolveConfigDir } from "./instance.mjs";

// config: the entry file's options (the initial ß). Returns
//   THREADS              thread → { repository, collection, module, file } of the threads.mjs that defines it
//   thread_definitions   thread → definition
//   listener_declarations, boilerplates   the merged results of listeners.mjs / boilerplate.mjs
//   modules_composed     the module names present in this run mode (mode suffix stripped)
export async function discoverThreads(config, { cwd, env = process.env } = {}) {
    const repositories = config.REPOSITORIES || [cwd];
    const thread_definitions = {};
    const threads_loader = {};
    const boilerplates = {};
    const listener_declarations = {};
    const modules_composed = new Set();
    // The directory a module's own configuration lives in. A listeners.mjs may
    // have to read it to know the port it will bind, and the master has no ß.
    const cfg = resolveConfigDir({ config, env });
    const isDir = (e) => e.isDirectory() || e.isSymbolicLink();
    const isProd = env.NODE_ENV === "production";

    // One of the three master-read files of a module: imported, its default export called with `argument`.
    async function read(context, argument) {
        const exports = await importFile.call(context, context.repository, context.collection, context.module, context.file);
        return (await exports.default.call(context, argument)) || {};
    }

    for (const repository of repositories) {
        const collections = fs.readdirSync(repository, { withFileTypes: true }).filter((e) => (e.name.endsWith("-modules") || e.name.endsWith("-loaders")) && isDir(e));
        for (const { name: collection } of collections) {
            const modules = fs.readdirSync(path.join(repository, collection), { withFileTypes: true }).filter(isDir);
            for (const { name: module } of modules) {
                // @dev / @prod module-folder targeting — skip a mode-mismatched module folder so a gated
                // module's threads.mjs / boilerplate.mjs never registers. Mirrors the thread-side gate in
                // module-manager (which uses ß.DEV/ß.PROD); the master has no ß, so it gates on NODE_ENV.
                const at = module.lastIndexOf("@");
                const modeSuffix = at >= 0 ? module.slice(at + 1) : "";
                if (modeSuffix === "dev" && isProd) continue;
                if (modeSuffix === "prod" && !isProd) continue;
                modules_composed.add(module.split("@")[0]);

                const entries = fs.readdirSync(path.join(repository, collection, module));
                if (entries.includes("threads.mjs")) {
                    const context = { repository, collection, module, file: "threads.mjs" };
                    const results = await read(context, config);
                    for (const thread in results) threads_loader[thread] = context;
                    Object.assign(thread_definitions, results);
                }
                // A listener outside the thread registry states the port it will actually bind, before the
                // master allocates anything — the only way a module-configured port can be owned and
                // reserved by a process that cannot read module configuration.
                if (entries.includes("listeners.mjs"))
                    Object.assign(listener_declarations, await read({ repository, collection, module, file: "listeners.mjs" }, { config, env, cfg }));
                if (entries.includes("boilerplate.mjs")) Object.assign(boilerplates, await read({ repository, collection, module, file: "boilerplate.mjs" }, config));
            }
        }
    }

    const THREADS = Object.fromEntries(Object.keys(thread_definitions).map((name) => [name, threads_loader[name]]));
    return { THREADS, boilerplates, thread_definitions, listener_declarations, modules_composed };
}

// thread → [dependency names], from each definition's `dependency` (a name or an array of names). Throws, with a
// message for the master's FATAL line, when a dependency does not exist or the graph has a cycle: either would
// leave a thread waiting for good.
export function resolveDependencies(thread_definitions) {
    const threads = Object.keys(thread_definitions);
    const depsMap = new Map();
    for (const thread of threads) {
        const dep = thread_definitions[thread].dependency;
        const deps = dep === undefined ? [] : Array.isArray(dep) ? dep : [dep];
        depsMap.set(thread, deps);
        const missing = deps.find((d) => !thread_definitions[d]);
        if (missing !== undefined) throw new Error(`Thread "${thread}" depends on "${missing}" which does not exist`);
        // boundTo (core/thread-supervisor.mjs) and persona (core/thread-persona.mjs) are manual-thread contracts: a
        // mistake would leave a thread nobody stops, or a persona thread started at boot without its launch arguments.
        const { boundTo, persona, lifecycle } = thread_definitions[thread];
        if ((boundTo !== undefined || persona !== undefined) && lifecycle !== "manual") throw new Error(`Thread "${thread}" declares boundTo/persona but is not manual`);
        if (persona !== undefined && persona !== "launch") throw new Error(`Thread "${thread}" declares persona "${persona}"; the only value is "launch"`);
        if (boundTo !== undefined && thread_definitions[boundTo]?.lifecycle !== "manual")
            throw new Error(`Thread "${thread}" is boundTo "${boundTo}", which is not a manual thread`);
    }

    // Kahn's algorithm: what cannot be ordered is on a cycle (or behind one).
    const inDegree = new Map(threads.map((t) => [t, depsMap.get(t).length]));
    const dependents = new Map(threads.map((t) => [t, []]));
    for (const [thread, deps] of depsMap) for (const dep of deps) dependents.get(dep).push(thread);
    const queue = threads.filter((t) => inDegree.get(t) === 0);
    for (let t = queue.shift(); t !== undefined; t = queue.shift()) {
        for (const dependent of dependents.get(t)) {
            inDegree.set(dependent, inDegree.get(dependent) - 1);
            if (inDegree.get(dependent) === 0) queue.push(dependent);
        }
    }
    const cycled = threads.filter((t) => inDegree.get(t) > 0);
    if (cycled.length) throw new Error(`Circular dependency detected among threads: ${cycled.join(", ")}`);
    return depsMap;
}
