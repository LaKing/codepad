// @DOC Boot-free restatement of the thread-targeting rules (which suffix a thread loads) for reload-plan.mjs.
//
// Each predicate restates one live rule over a thread DEFINITION (ß.thread(name)) instead of the
// running thread, so a planner outside the application can ask it for every thread at once:
//   appliesDir        ß.thread.loadTargetDirectories (core/init-threads.mjs): <base>@<suffix>/ directories
//   appliesFile       ß.thread.fileSuffixApplies (core/init-threads.mjs): <name>@<suffix>.mjs inside them
//   appliesModuleFile the module entry targets (core/module-manager.mjs, loadModule): module@<suffix>.mjs
//   moduleLoaded      @dev/@prod module folders and <name>@<thread>-modules collections (module-manager.mjs)
//   frontendBuilds    the builds a Vue directory feeds (@vue-modules/vite/fun@builder/vueTargetDirectories.mjs)
//   appliesChannel    the channel directories of a build (@fastify-modules/channelio/store@servers/socketiers.mjs)
// @system-modules/selftest-cli/selftest/reload-plan-agreement.mjs compares the first two and the last two with the live
// functions on every thread and pins the module entry literals, so a drift fails the boot selftests.

function modeApplies(suffix, dev) {
    if (suffix === "dev") return dev === true;
    if (suffix === "prod") return dev !== true;
    return undefined;
}

// The role and role-property names a directory suffix may carry for this thread.
export function threadFacets(definition = {}) {
    const roles = Object.keys(definition.roles || {});
    const properties = [];
    for (const role of roles) {
        for (const [property, value] of Object.entries(definition.roles[role] || {})) {
            if (["string", "number", "boolean"].includes(typeof value)) properties.push(role + "." + property + ":" + String(value));
        }
    }
    return { roles, properties };
}

export function appliesDir(suffix, thread, definition, dev) {
    if (suffix === undefined || suffix === "") return true;
    const mode = modeApplies(suffix, dev);
    if (mode !== undefined) return mode;
    if (suffix === thread) return true;
    const { roles, properties } = threadFacets(definition);
    return roles.includes(suffix) || properties.includes(suffix);
}

export function appliesFile(suffix, thread, dev) {
    if (suffix === undefined || suffix === "") return true;
    const mode = modeApplies(suffix, dev);
    if (mode !== undefined) return mode;
    return suffix === thread;
}

export function appliesModuleFile(suffix, thread, definition, dev) {
    if (suffix === undefined || suffix === "") return true;
    const mode = modeApplies(suffix, dev);
    if (mode !== undefined) return mode;
    return suffix === thread || threadFacets(definition).roles.includes(suffix);
}

// collectionThread: the <thread> of a <name>@<thread>-modules collection, or null.
export function moduleLoaded(module, collectionThread, thread, dev) {
    if (collectionThread && collectionThread !== thread) return false;
    const at = module.lastIndexOf("@");
    const suffix = at >= 0 ? module.slice(at + 1) : "";
    return modeApplies(suffix, dev) !== false;
}

// The file suffix as each loader reads it. fun/run/store/hooks/config/aid/rpc take it from the FIRST dot
// segment (core/target-files.mjs, `file.split(".")[0].split("@")[1]`); selftest strips ".mjs" and keeps internal dots
// (@boilerplate-loaders/selftest/include/load.mjs, listTests). The two differ for a name like a.b@worker.mjs.
export function loaderFileSuffix(loader, file) {
    if (loader === "selftest") {
        const base = file.endsWith(".mjs") ? file.slice(0, -4) : file;
        const at = base.indexOf("@");
        return at >= 0 ? base.slice(at + 1) : "";
    }
    return file.split(".")[0].split("@")[1] ?? "";
}

// The loaders whose directory loader filters files by suffix (fileSuffixApplies). rpc is not one:
// it registers a remote stub per file name on every thread whose rpc directory applies.
export const FILE_FILTERED_LOADERS = new Set(["fun", "run", "store", "hooks", "config", "selftest", "aid", "commands"]);

export const FRONTEND_DIR = /^(vue(@.+)?|.+\.vue)$/;
const buildOf = (definition) => definition?.roles?.servers?.build;

// The builds a Vue directory feeds. Its suffix names a facet of the thread called like the build, never of the server.
export function frontendBuilds(dir, threads, dev) {
    if (!FRONTEND_DIR.test(dir)) return [];
    const builds = [...new Set(Object.values(threads).map(buildOf).filter(Boolean))];
    if (dir.endsWith(".vue")) return builds.filter((build) => build === dir.slice(0, -".vue".length));
    const suffix = dir.split("@")[1];
    // A build no thread is named after has the unsuffixed and the mode directories only.
    return builds.filter((build) => (modeApplies(suffix, dev) ?? (suffix === undefined || threads[build] !== undefined)) && appliesDir(suffix, build, threads[build], dev));
}

// Whether a servers thread loads a channel directory: every one reads the tag, each takes its own build's directories.
// A thread without a build loads those of "landingpage", as socketiers.mjs does. Any other directory answers true.
export function appliesChannel(dir, definition, threads) {
    const build = buildOf(definition) || "landingpage";
    if (/\.(channel|socket)$/.test(dir)) return dir.slice(0, dir.lastIndexOf(".")) === build;
    return !dir.startsWith("channel@") || Object.hasOwn(threads[build]?.roles ?? {}, dir.slice("channel@".length));
}
