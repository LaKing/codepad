// @DOC Boot-free answer to "which module files load on which thread": the threads of a tree, and the files of its modules that each one loads.
//
// The rules are those of core/module-manager.mjs (loadModule, loadRepositories), core/init-threads.mjs
// (loadTargetDirectories, fileSuffixApplies), the directory loaders and @fastify-modules/channelio
// fun/channelDirectories.mjs. Keep in step.
//
// Decision: an over-approximation. A file that no loader reads by name and no file imports (a basedata/ definition, a
// datafields/ file) counts on every thread that its suffixes allow, because its own loader is not known here. A file that
// another file imports counts only where an importer loads.
import fs from "node:fs";
import path from "node:path";
import { discoverThreads } from "../core/thread-discovery.mjs";
import { importSpecifiers } from "./import-specifiers.mjs";

const LOADED_BY_NAME = new Set(["aid", "commands", "config", "fun", "hooks", "rpc", "run", "selftest", "store"]);
const MODES = { development: "dev", production: "prod" };

// → [{ name, names, targets, roles, mode }], one per thread and run mode (both modes carry the same name); a persona thread has one per thread it can serve.
//   names: what a file suffix may say on this thread; targets: what a directory or module@ suffix may say.
export async function threadViews(roots) {
    const views = [];
    for (const [NODE_ENV, mode] of Object.entries(MODES)) {
        const { thread_definitions: threads } = await discoverThreads({ REPOSITORIES: roots }, { cwd: roots[0], env: { ...process.env, NODE_ENV } });
        const view = (name, roles, persona) => {
            const names = new Set([name, mode, ...(persona === undefined ? [] : [persona])]);
            const targets = new Set(names);
            for (const [role, properties] of Object.entries(roles)) {
                targets.add(role);
                for (const [key, value] of Object.entries(properties ?? {})) if (["string", "number", "boolean"].includes(typeof value)) targets.add(role + "." + key + ":" + value);
            }
            views.push({ name: name + (persona === undefined ? "" : " as " + persona), names, targets, roles, mode });
        };
        const served = Object.entries(threads).filter(([, { roles, lifecycle }]) => roles?.servers?.build && lifecycle !== "manual");
        for (const [name, { persona, roles = {} }] of Object.entries(threads)) {
            if (persona !== "launch") view(name, roles);
            else for (const [serving, definition] of served) view(name, definition.roles, serving);
        }
    }
    return views;
}

// The relative imports of one source, as real paths; a specifier that resolves to no file is dropped.
export function relativeImports(parser, file, source) {
    if (!source.includes("import") && !source.includes("export")) return [];
    const from = path.dirname(fs.realpathSync(file));
    return importSpecifiers(parser, source).flatMap(({ specifier }) => {
        if (!specifier.startsWith(".")) return [];
        const target = path.resolve(from, specifier);
        return fs.existsSync(target) ? [fs.realpathSync(target)] : [];
    });
}

function moduleLoads({ collection, directory }, { names, mode }) {
    const at = collection.indexOf("@", 1);
    if (at !== -1 && !names.has(collection.slice(at + 1).replace(/-(general|loaders|modules)$/, ""))) return false;
    const suffix = directory.split("@")[1];
    return !Object.values(MODES).includes(suffix) || suffix === mode;
}

// Whether a file loads without being imported. own: its path below the module.
function loadsItself(own, imported, { names, targets, roles }) {
    const parts = own.split("/");
    if (parts.length === 1) {
        const entry = /^module(?:@(.+))?\.mjs$/.exec(own);
        return entry ? entry[1] === undefined || targets.has(entry[1]) : own.startsWith("ß.");
    }
    const [kind, suffix] = parts[0].split("@");
    if (suffix !== undefined && !targets.has(suffix)) return false;
    if (kind.endsWith(".channel") && kind.slice(0, -".channel".length) !== roles.servers?.build) return false;
    if ((kind === "aid" || kind === "channel") && roles.servers === undefined) return false;
    const fileSuffix = parts.at(-1).split(".")[0].split("@")[1];
    if (fileSuffix !== undefined && !(kind === "rpc" ? targets : names).has(fileSuffix)) return false;
    return LOADED_BY_NAME.has(kind) ? parts.length === 2 : !imported;
}

// files: Map<real path, { collection, directory, own, imports }>. → the real paths that load on the thread of `view`.
export function filesOfThread(files, view) {
    const imported = new Set([...files.values()].flatMap((file) => file.imports));
    const loaded = new Set();
    const load = (real) => {
        if (loaded.has(real) || !files.has(real)) return;
        loaded.add(real);
        files.get(real).imports.forEach(load);
    };
    for (const [real, file] of files) if (moduleLoads(file, view) && loadsItself(file.own, imported.has(real), view)) load(real);
    return loaded;
}
