// @DOC Central module management and context creation
/* @DOC
## Module Manager
Central module management for the Boilerplate framework.

### Responsibilities
- Module discovery and loading from repositories
- Context creation for each module with logging and utility functions
- Dependency tracking via `this.impose()`
- Loader registration for custom module processing (hooks, fun, run, rpc, etc.)

### Key Functions
A selection, not the exported surface — `core/documentation.md` § ModuleManager
tables every member this factory returns (registry funnel, resolver, listing,
context access, gated-module record, and the read-only aid release-profile
projections).
- `loadRepositories(repos)` - Scans and loads all module collections
- `getModuleContextForResource(module, file, { role })` - Creates context for a specific file. role: "module" (default), "test" or "operator", see Relations
- `registerModuleLoader(name, fn, options)` - Registers a custom loader. requiresDirectory restricts it to modules with the named directory.
- `setCommonContextFunction(fn)` - Adds function available in all module contexts

- `sealRelations()` - Called once by thread.mjs when the last boot step has run

### Relations
The relations of this thread are built during boot and sealed at its end. During boot, `this.ingress` records
the relation and `this.impose` the value it guards; an absent target or an undefined value stops the thread
(exit 108 / 107). After the seal nothing is recorded: `this.ingress` reaches only a module that the calling module
reached during boot, and every refusal is a logged throw, so the failure ends one call and not the thread.
A relation belongs to the module, not to the file.

Two roles observe a module and never record a relation of it:
- `test` (the selftest loader): `this.ingress.ontest.declared(ß.module.X)` reaches a module that the tested module
  reached during boot, `this.ingress.ontest.extra(ß.module.X)` any loaded module. The plain call keeps the module's own
  rule and does not refuse the role: a test hands its context to helpers of the module, which call it. That a test file
  does not write the plain call is checked offline (tooling/check-ingress-at-boot.mjs).
- `operator` (the CLI eval and exec): the plain call reaches any loaded module.
In a module's own context `ingress.ontest` throws.

### Context Variables
Each module context includes: repository, collection, module, file, log, error, notice, import, impose, ingress, invoke
*/

// goal is to have an interface, remote modules should also be called over this.something
// first, all modules all checked for a module.mjs, if so it is executed so that boot steps can be registered
// if a module has no module.mjs it is registered as a module with its source

import path from "node:path";
import fs from "node:fs";
import importFile from "./import.mjs";
import CoreLoader from "./core-loader.mjs";
import * as print from "../logging/include/print.mjs";
import { threadMode } from "./unit-mode.mjs";
import { sourceRepositoryDirs } from "./thread-persona.mjs";
import { aidReleaseDenial, aidReleaseWithheld, shippingAidIdentities, withheldAidIdentities, withheldAidModules } from "./aid-release-profile.mjs";

function isObject(i) {
    return Object.prototype.toString.call(i) === "[object Object]";
}

// The intention behind associations to be able to track dependencies of functions
const β = Symbol.for("β");

const $CLEAR = "\x1b[0m";
const $RED = "\x1b[31m";
const $YELLOW = "\x1b[33m";

const MODULE_LOAD_TIMEOUT = 30000; // 30 seconds per module loader/init

// Bounds a loader or a module.mjs, it does not cancel it: on expiry the boot fails while the work may still run.
// The timer is cleared when the work settles first; a boot arms one per module and loader, several thousand in all.
function withTimeout(promise, ms, label) {
    let timer;
    const expiry = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Timeout after ${ms}ms: ${label}`)), ms);
    });
    return Promise.race([promise, expiry]).finally(() => clearTimeout(timer));
}

// the impose function should verify that dependencies are present
function impose(...elements) {
    for (const i of elements)
        if (Object.prototype.toString.call(i) === "[object Undefined]") {
            print.lastWords("Imposition Error!\n" + new Error().stack);
            process.exit(108);
        }
    return elements[0];
}

// FactoryCollections are those module collections that came with the framework, all the other module collections are project specific
function isFactoryCollection(collection) {
    return collection.startsWith("@");
}

// A string representation of the resource, for the dependency edge `this.impose` records.
// `this.impose` is documented as an availability guard for ANY defined value, so a plain value
// (a ß global object such as ß.faultListeners, a class instance) must get a key as well: its
// ß name when it is a ß own property, else its type. Only data properties are compared, so no
// ß getter runs here. A value without a key would have to throw, and that kills the thread at boot.
function solidKey(fn) {
    if (typeof fn?.[β] !== "function") {
        if (typeof fn === "function") return fn.name;
        const descriptors = Object.getOwnPropertyDescriptors(ß);
        const name = Object.keys(descriptors).find((k) => "value" in descriptors[k] && descriptors[k].value === fn);
        return name ? "ß." + name : Object.prototype.toString.call(fn);
    }
    const that = fn[β]();
    if (ß.isObject(that)) {
        // at least the file must be present, any file is allocateable by the core loader
        const { repository = "", collection = "", module = "", file = "" } = that;
        return path.join(repository, collection, module, file);
    }
    if (ß.isArray(that)) {
        const keys = [];
        for (const a of that.filter(ß.is)) {
            const { repository = "", collection = "", module = "", file = "" } = ß.isFunction(a) ? a() : a;
            keys.push(path.join(repository, collection, module, file));
        }
        return keys.join(" ");
    }
}

// loggers accept console.log parameters,functions are called with the module context
export default function ({ THREAD } = {}) {
    ß.module = ß.module || ((m) => ß.module[m]);

    // per module context, module name as key, context object as value
    const ModuleContext = new Map();

    // Modules skipped by @dev/@prod module-folder targeting because their suffix does not
    // match the current run mode. Recorded (not loaded) so the framework can reconcile away
    // their declared data footprint in production — see reconcileGatedModules.
    const GatedModules = [];

    // Migration modules: a module holding a migration.json in a collection named *migration-modules. They are not
    // loaded with their collection: the selector (set by the migration runner, on the worker) names the ones whose
    // completion record is missing, and only those are loaded, after every other module (loadDeferredModules). One
    // without a selector, or not named by it, is never imported: a completed migration costs this thread nothing.
    // The collection name bounds the lookup, so no other module directory is probed for the file.
    const MIGRATION_COLLECTION = /migration-modules$/;
    const MIGRATION_FILE = "migration.json";
    const DeferredModules = [];
    let deferredSelector = null;

    // common functions for all modules, executed at load, custom string as key, function as value
    const ModuleLoaders = new Map();

    // common functions for all modules, that are applied into the context, context key string as name, function as value
    const ModuleFunctions = new Map();

    // represent module relationships, custom string as key, value is an object with resource and executor objects
    const ModuleRelations = new Map();
    // module name → the module names it reached with ingress during boot: what ingress answers from once sealed
    const Reached = new Map();
    let sealed = false;

    // the core loader allocates constants and functions to the boilerplate global. this will be the first that a module does.
    ModuleLoaders.set("ß", {
        loader: async function coreLoader() {
            await CoreLoader.call(this, { repository: this.repository, collection: this.collection, module: this.module });
        },
    });

    // the module might have mjs files in it's folder, these are processed after all loaders are complete.
    async function mjsLoader(source) {
        const { repository, collection, module } = this;
        let Context = ModuleContext.get(module);

        const exports = await importFile.call(this, repository, collection, module, source);

        // add this context to every export, and the bound function is assigned to the module context
        for (const i of Object.keys(exports)) if (typeof exports[i] === "function") exports[i] = exports[i].bind(this);
        Object.assign(Context, exports);

        // call the default export of the module.mjs, and assign the returned values and functions to module context directly
        if (typeof exports.default === "function")
            Object.assign(Context, (await withTimeout(exports.default.call(this), MODULE_LOAD_TIMEOUT, `${module} ${source}`)) || {});
        ModuleContext.set(module, Context);
    }

    function registerModuleLoader(name, fn, options = {}) {
        ModuleLoaders.set(fn.name + " ⇶ " + name, { loader: fn, folder: options?.requiresDirectory === true ? name : undefined });
    }

    function getLoggers(module, file) {
        const context = { module };
        if (file) context.file = file;
        const functions = {};
        for (const [label, logger] of Object.entries(ß.getLoggers())) {
            function fn(...args) {
                // Don't spread if this is the module context itself (has repository property)
                // Only spread custom additional context passed via .call({document: id}, ...)
                const o = isObject(this) && this !== ß && !this.repository ? this : {};
                // Return the logger's result: restores the documented
                // composition for this.err/this.error (throw returns a real Error)
                // and this.try (yields fn's result, not undefined).
                return logger.call({ ...context, ...o }, ...args);
            }

            const identifier = [label, module, file];
            if (file) identifier.push(file);
            Object.defineProperty(fn, "name", { value: identifier.join(" ") });

            functions[label] = fn;

            fn.module = module;
            fn.file = file;
            fn.label = label;
            fn.logger = logger;
        }
        return functions;
    }

    // ── ingress: the per-context, identity-bearing accessor for another module's context.
    // Replaces the global ß.module(name) for cross-module reach, but carries the CALLER's
    // identity (the bound context) so the manager records the dependency edge. It returns the FULL
    // target context: there is no egress restriction of a module's surface. The pyramid (no cycle
    // among the recorded edges) is enforced at boot by @system-modules/namespace-scan, exit 109.
    // See @boilerplate/documentation/closed-namespace-module-system.md.
    function recordIngress(caller, target) {
        const Resource = function getModuleResource() {
            return target;
        };
        const Executor = function getModuleExecutor() {
            return caller;
        };
        const key = path.join(caller.repository, caller.collection, caller.module, caller.file || "*") + " <- " + solidKey(target);
        ModuleRelations.set(key, { Resource, Executor });
        if (!Reached.has(caller.module)) Reached.set(caller.module, new Set());
        Reached.get(caller.module).add(target.module);
    }

    const siteOf = ({ repository, collection, module, file }) => path.join(repository, collection, module, file || "*");

    // moduleNameOf normalizes an ingress argument to a module name: a string is used verbatim;
    // any [β]-bearing object — a module MARKER (ß.module.xyz), a module context, or a
    // loader-wrapped function — is resolved to its owning module. So this.ingress("assistant")
    // and this.ingress(ß.module.assistant) are equivalent.
    function moduleNameOf(arg) {
        if (typeof arg === "string") return arg;
        if (arg !== null && arg !== undefined && typeof arg[β] === "function") return arg[β]().module;
        return undefined;
    }

    // resolveModule is the single indirection through which ingress reaches a peer — the seam
    // where the future egress (public-surface) restriction will be applied without touching
    // any call site. strict=true (call form) exits on an unknown / invalid target, or throws once the
    // relations are sealed; strict=false (property form) returns undefined, mirroring the lenient ß.module it replaces.
    // free: the caller may reach any loaded module.
    function resolveModule(caller, arg, strict, free = caller.role === "operator") {
        const name = moduleNameOf(arg);
        const target = name === undefined ? undefined : ModuleContext.get(name);
        ß.selftest?.observer?.active?.lookup("ingress", name, target);
        if (target === undefined) {
            if (!strict) return undefined;
            if (sealed) throw ß.err("Ingress refused: unknown module", JSON.stringify(name ?? String(arg)), "requested by", siteOf(caller));
            print.lastWords($YELLOW, ß.THREAD_LOGGING_PREFIX || ß.THREAD, $RED, "Ingress Error! Unknown module", JSON.stringify(name ?? arg), "requested by", siteOf(caller), $CLEAR, "\n" + new Error().stack);
            process.exit(108);
        }
        if (free) return target;
        if (!sealed) {
            if (caller.role === "module") recordIngress(caller, target);
        } else if (target.module !== caller.module && !Reached.get(caller.module)?.has(target.module)) {
            const remedy = caller.role === "test" ? "use ingress.ontest.extra for a module that only the test needs" : "declare it in module.mjs";
            throw ß.err("Ingress refused:", siteOf(caller), "reaches", target.module + ", which", caller.module, "did not reach during boot;", remedy);
        }
        return target;
    }

    // makeIngress returns a per-context callable Proxy:
    //   this.ingress("assistant")   — call form, strict (exit 108 on unknown module; a throw after boot)
    //   this.ingress.assistant      — property form, lenient (undefined on unknown)
    //   this.ingress.ontest         — the two forms of a selftest: declared(target) and extra(target)
    // The symbol / then / catch / finally / own-function-property guards keep the Proxy safe
    // to await, inspect, or duck-type without misreading a runtime probe as a module name.
    function makeIngress(caller) {
        const call = (targetName) => resolveModule(caller, targetName, true);
        const ontest = {
            declared: (target) => resolveModule(caller, target, true, false),
            extra: (target) => resolveModule(caller, target, true, true),
        };
        return new Proxy(call, {
            get(fn, prop, receiver) {
                if (prop === "ontest") {
                    if (caller.role === "module") throw ß.err("Ingress refused: ingress.ontest is for selftests, used in", siteOf(caller));
                    return ontest;
                }
                if (typeof prop === "symbol" || prop === "then" || prop === "catch" || prop === "finally" || prop in fn) {
                    return Reflect.get(fn, prop, receiver);
                }
                return resolveModule(caller, prop, false);
            },
        });
    }

    function getExtendedFunctions(repository, collection, module, file = "*", role = "module") {
        const functions = {
            import: (source) => importFile.call({ repository, collection, module, file: source }, repository, collection, module, source),
            ingress: makeIngress({ repository, collection, module, file, role }),
            impose: (fn) => {
                // Before the guard: ß.imposed ends the process.
                if (sealed && fn === undefined) throw ß.err("Impose refused: an undefined value in", siteOf({ repository, collection, module, file }));
                fn = (ß.imposed || impose)(fn);
                if (sealed || role !== "module") return fn;
                const Resource = function getModuleResource() {
                    return fn;
                };
                const Executor = function getModuleExecutor() {
                    return { repository, collection, module, file };
                };

                let key = path.join(repository, collection, module, file);
                key += " <- ";
                key += solidKey(fn);

                ModuleRelations.set(key, {
                    Resource,
                    Executor,
                });

                return fn;
            },
            invoke: async (fn = () => {}) => {
                try {
                    return await fn();
                } catch (e) {
                    print.error($YELLOW, ß.THREAD_LOGGING_PREFIX || ß.THREAD, repository, collection, module, file, $RED, "Catched an error.", $CLEAR);
                    đ(e);
                }
            },
            Error: class extends (ß.FrameworkError || Error) {
                constructor(message = "Error") {
                    super(message);
                    this.name = "Error in " + path.join(repository, collection, module, file);
                    Object.assign(this, { repository, collection, module, file });
                    // Confidential scope (ß.confidential): this line is a logging sink as the base class's is
                    // (logging/ß.FrameworkError.mjs), and the message there is routinely composed from the payload.
                    const said = typeof ß.confidential === "function" && ß.confidential.active() ? ß.confidential.errorText(this) : message;
                    print.error($YELLOW, ß.THREAD_LOGGING_PREFIX || ß.THREAD, module, file, $RED, said, $CLEAR);
                }
            },
        };
        return functions;
    }

    function createContext(repository, collection, module) {
        const Loggers = getLoggers(module);
        const ExtendedFunctions = getExtendedFunctions(repository, collection, module);

        const context = { repository, collection, module, ...Loggers, ...ExtendedFunctions };

        // Add getter for resource tracking
        context[β] = () => ({
            repository,
            collection,
            module,
        });

        Object.defineProperty(context[β], "name", {
            value: "getModuleContextResource " + [repository, collection, module].join(" / "),
            writable: false,
        });

        return context;
    }

    // each module has a context, and we can specialise the context functions to files/resources within the module.
    // ResourceContext inherits from Context via prototype chain, so module-level properties (run, fun, etc.) resolve live.
    function getModuleContextForResource(module, file, { role = "module" } = {}) {
        const Context = ModuleContext.get(module);
        const { repository, collection } = Context;

        const Loggers = getLoggers(module, file);
        const ExtendedFunctions = getExtendedFunctions(repository, collection, module, file, role);

        for (const [label, fn] of ModuleFunctions) {
            ExtendedFunctions[label] = fn.bind(Context);
        }

        // Use prototype chain: file-specific properties on ResourceContext, module-level on Context
        const ResourceContext = Object.create(Context);
        Object.assign(ResourceContext, {
            file,
            ...Loggers,
            ...ExtendedFunctions,
        });

        return ResourceContext;
    }

    // Classify a readdir entry as file/dir/dead, resolving symlinks safely (issue
    // #014). A dangling symlink (uplink module renamed/removed) is logged once,
    // naming the link and its target, and reported as "dead" so callers skip it
    // instead of crashing boot on an unguarded fs.statSync ENOENT.
    function classifyEntry(dir, entry, where) {
        if (!entry.isSymbolicLink()) return { name: entry.name, kind: entry.isFile() ? "file" : entry.isDirectory() ? "dir" : "other" };
        try {
            const st = fs.statSync(path.join(dir, entry.name));
            return { name: entry.name, kind: st.isFile() ? "file" : st.isDirectory() ? "dir" : "other" };
        } catch {
            let target = "?";
            try { target = fs.readlinkSync(path.join(dir, entry.name)); } catch { /* unreadable link */ }
            ß.error("module-manager: dangling symlink skipped in", where + ":", entry.name, "→", target);
            return { name: entry.name, kind: "dead" };
        }
    }

    // module loading is the processing of loaders, and we return the final mjsloaders, as functions
    async function loadModule({ repository, collection, module }) {
        const Context = createContext(repository, collection, module);

        const modulepath = path.join(repository, collection, module);

        const entries = fs.readdirSync(modulepath, { withFileTypes: true });
        // Guard dangling symlinks: the uplink deployment model builds
        // module trees out of symlinks; a dead link (source module renamed/removed)
        // must degrade that entry only — a clear "dangling symlink X → Y" line, not
        // an unguarded fs.statSync ENOENT that aborts the whole module load.
        const resolved = entries.map((entry) => classifyEntry(modulepath, entry, collection + "/" + module));
        const files = resolved.filter((r) => r.kind === "file").map((r) => r.name);
        const folders = resolved.filter((r) => r.kind === "dir").map((r) => r.name);

        Context.files = files;
        Context.folders = folders;
        ModuleContext.set(module, Context);

        // Directory loaders check the same live list on entry. Avoid binding loggers,
        // creating an ingress context and arming a timer for a guaranteed no-op.
        for (const [name, { loader, folder }] of ModuleLoaders) {
            if (folder !== undefined && !Context.folders.includes(folder)) continue;
            await withTimeout(loader.call(getModuleContextForResource(module, name), name), MODULE_LOAD_TIMEOUT, `${module} loader ${name}`);
        }

        const mjsloaders = [];

        // A persona thread (core/thread-persona.mjs) also loads its persona's entry point.
        const targets = new Set(["module.mjs", "module@" + THREAD + ".mjs", "module@" + ß.thread.persona() + ".mjs"]);
        for (const role of Object.keys(ß.thread()?.roles || {})) targets.add("module@" + role + ".mjs");
        // Asked of the kernel, not of ß.DEV/ß.PROD: a -general module that sorts before the constants loads here too.
        targets.add(threadMode() === "production" ? "module@prod.mjs" : "module@dev.mjs");
        for (const target of targets) if (Context.files.includes(target)) mjsloaders.push(mjsLoader.bind(getModuleContextForResource(module, target), target));
      
        return mjsloaders;
    }

    // `only`: the module names to take (loadDeferredModules); absent, the whole collection.
    async function loadModuleCollection({ repository, collection, only }) {
        const collectionDir = path.join(repository, collection);
        const deferredOpen = only !== undefined;
        const modules = fs
            .readdirSync(collectionDir, { withFileTypes: true })
            .map((entry) => classifyEntry(collectionDir, entry, collection)) // skip dangling symlinks
            .filter((r) => r.kind === "dir")
            .map((r) => r.name)
            // Load order is a contract: a module relies on the globals and loaders of the ones before it.
            // Sorted here, by name, and not left to the order a directory listing happens to come in.
            .sort()
            .filter((name) => !deferredOpen || only.has(name));
        const mjsloaders = [];
        for (const module of modules) {
            // @dev / @prod module-folder targeting — a whole module gated by run mode,
            // parallel to the @thread/@role file & directory suffixes. Identity is left as
            // the directory name (no strip): a mode-gated module only ever loads in its own
            // mode and nothing references it, so the loaders' `this.module`-as-path stays
            // correct. A gated-out module is recorded (not loaded) so production can
            // reconcile away the databases/collections it declares — see reconcileGatedModules.
            const at = module.lastIndexOf("@");
            const modeSuffix = at >= 0 ? module.slice(at + 1) : "";
            if ((modeSuffix === "dev" || modeSuffix === "prod") && !ß.thread.fileSuffixApplies(modeSuffix)) {
                GatedModules.push({ repository, collection, module, mode: modeSuffix });
                continue;
            }
            if (MIGRATION_COLLECTION.test(collection) && !deferredOpen && fs.existsSync(path.join(collectionDir, module, MIGRATION_FILE))) {
                DeferredModules.push({ repository, collection, module, directory: path.join(collectionDir, module) });
                continue;
            }
            // Module names are globally unique across every collection of every
            // repository — this map is keyed by the name alone. The rule is
            // restated boot-free in @boilerplate/tooling/check-module-names.mjs,
            // which names both paths and the rule without needing a tree that
            // boots; keep the two in step (its selftest pins the discovery
            // literals this file owns).
            if (ModuleContext.has(module)) {
                // The exit follows: the logger's line is the process's last words.
                print.patiently(() =>
                    ß.error(
                        "Can not import a module that is already defined. " +
                            collectionDir +
                            "/" +
                            module +
                            " is already loaded from " +
                            ModuleContext.get(module).repository +
                            "/" +
                            ModuleContext.get(module).collection,
                    ),
                );
                process.exit(72);
            }
            mjsloaders.push(...(await loadModule({ repository, collection, module })));
        }
        return mjsloaders;
    }

    // Called once by thread.mjs after the general, loaders and modules collections: the selector sees every deferred
    // module and answers the names to load; they load like any module (loaders, module.mjs, boot steps).
    async function loadDeferredModules() {
        if (DeferredModules.length === 0 || deferredSelector === null) return [];
        const selected = new Set(await deferredSelector(DeferredModules.map((entry) => ({ ...entry }))));
        const mjsloaders = [];
        for (const collection of new Set(DeferredModules.filter((entry) => selected.has(entry.module)).map((entry) => entry.collection))) {
            const { repository } = DeferredModules.find((entry) => entry.collection === collection);
            const only = new Set(DeferredModules.filter((entry) => entry.collection === collection && selected.has(entry.module)).map((entry) => entry.module));
            mjsloaders.push(...(await loadModuleCollection({ repository, collection, only })));
        }
        await Promise.all(mjsloaders.map((fn) => fn()));
        return [...selected];
    }

    async function loadRepositories(repositories = [ß.CWD]) {
        // Sorted for the reason the modules of a collection are (loadModuleCollection). A persona thread launched with a
        // source root takes its application collections from there (core/thread-persona.mjs); null everywhere else.
        const listed = repositories.map((repository) => ({ repository, dirs: fs.readdirSync(repository).sort() }));
        const repositoryDirs = sourceRepositoryDirs(listed, ß.thread.source?.() ?? null);
        return {
            loadCollectionsBySuffix: async function (suffix) {
                const collectionNamefilter = (collection) => {
                    if (!collection.endsWith("-" + suffix)) return false;
                    // Thread-specific collections use @ notation: name@thread-modules (like hooks@login/)
                    // Skip position 0 — the @ prefix marks factory collections, not thread specificity
                    const atIndex = collection.indexOf("@", 1);
                    if (atIndex !== -1) {
                        const thread = collection.slice(atIndex + 1, collection.length - suffix.length - 1);
                        if (thread !== ß.THREAD && thread !== ß.thread.persona()) return false;
                    }
                    return true;
                };

                const mjsloaders = [];
                const factory_collections = [];
                const project_collections = [];
                for (const { repository, dirs } of repositoryDirs)
                    for (const collection of dirs.filter(collectionNamefilter))
                        if (isFactoryCollection(collection)) factory_collections.push({ repository, collection });
                        else project_collections.push({ repository, collection });

                for (const o of [...factory_collections, ...project_collections]) {
                    const list = await loadModuleCollection(o);
                    mjsloaders.push(...list);
                }
                await Promise.all(mjsloaders.map((fn) => fn()));
            },
        };
    }

    function listModules() {
        return Array.from(ModuleContext.keys()).sort();
    }

    function getModuleContext(module) {
        return ModuleContext.get(module);
    }
    function setModuleContext(module, context = {}) {
        const Context = ModuleContext.get(module);
        Object.assign(Context, context);
    }

    // ── Module export Registry: the single source of truth for each module's loader-registered
    // surfaces (run/fun/store/rpc/aid). Loaders funnel every registration through registerExports
    // rather than writing the global ß.<kind>[module] directly. Each (module, kind) has ONE shared
    // container, referenced by (a) this Registry and (b) the module's context (so this.<kind>.x
    // resolves it via the prototype chain). There is no global ß.<kind>[module] mirror: another
    // module reaches the container through this.ingress(...).
    // NB: hooks are NOT registered here — they are a name-keyed cross-module IoC registry
    // (ß.hooks[name]), not a per-module surface.
    const Registry = new Map(); // Map<module, { [kind]: container }>

    // ── The v1 aid release profile (aid-release-profile.mjs) is enforced HERE, on the way in.
    // registerExports is the ONE funnel every aid enters — the aid loader's file scan and
    // @ai-modules/custom-aids' dynamic registration both call it — and a withheld identity is
    // simply not registered. Being registered IS the reachable surface: resolveRunner (direct
    // `ß.aid`-style calls and runFunctionTool), listSurface (MCP tools/list, the assistant's
    // eligible pool, the personality pickers) and MCP tools/call's getModuleExports lookup all
    // read this Registry, so an absent entry closes list, call and grant at once, in every run
    // mode. Gating any higher would leave the call path resolving a caller-supplied name that
    // the listing had merely hidden.
    // One line per identity per process: a DECLARED withholding is expected at every boot (gray),
    // an unclassified identity is a review event (yellow) — the profile is fail-closed, so a new
    // aid stays inert until someone puts it on the shipping list.
    const aidDenialReported = new Set();

    // A withheld identity's RUNNER is dropped below and never reaches the Registry — that is
    // the whole release gate, and nothing here softens it. Its declared PROPERTY NAMES are
    // kept, because a list of argument names is a declaration and not a capability: it
    // resolves nothing, invokes nothing and hands out no schema object. It exists because
    // "revoke, not delete" classifies withheld aids IN ADVANCE
    // (@ai-modules/assistant/include/riskDetails.mjs and riskArgumentPolicy.mjs describe what each one would
    // change and which of its arguments a confirmation must name), and a coverage check for
    // those descriptions has to compare them against the aid's real input shape rather than
    // against a copy of itself.
    const WithheldAidDeclarations = new Map();

    function declaredAidPropertyNames(entry) {
        let properties = entry?.inputSchema?.properties;
        if (properties === undefined || properties === null || Object.keys(properties).length === 0) {
            // Legacy `properties` export — a static object, or a function computing one.
            try {
                properties = typeof entry?.properties === "function" ? entry.properties() : entry?.properties;
            } catch (e) {
                void e;
                properties = null;
            }
        }
        if (properties === null || properties === undefined || typeof properties !== "object") return null;
        const keys = Object.keys(properties);
        return keys.length > 0 ? keys : null;
    }

    function shippingAidTable(module, table) {
        const shipping = {};
        for (const name of Object.keys(table)) {
            const denial = aidReleaseDenial(module, name);
            if (denial === null) {
                shipping[name] = table[name];
                continue;
            }
            const id = module + "." + name;
            // The aid's own file load is the authoritative sighting. A denied identity can be
            // offered again by something that is not the aid — `selftest@servers/
            // release-profile-registry.mjs` re-attempts every withheld name with a bare stub to
            // prove the funnel refuses it — so a later table never overwrites a declaration that
            // was read, and only ever fills one that could not be.
            if ((WithheldAidDeclarations.get(id) ?? null) === null) WithheldAidDeclarations.set(id, declaredAidPropertyNames(table[name]));
            if (aidDenialReported.has(id)) continue;
            aidDenialReported.add(id);
            if (aidReleaseWithheld(module, name)) (ß.log || print.out)("aid release profile: " + id + " is not registered — " + denial);
            else (ß.ntc || print.error)("aid release profile: " + id + " is not registered — " + denial);
        }
        return shipping;
    }

    function registerExports(module, kind, table) {
        if (kind === "aid") table = shippingAidTable(module, table);
        let kinds = Registry.get(module);
        if (kinds === undefined) {
            kinds = {};
            Registry.set(module, kinds);
        }
        let container = kinds[kind];
        if (container === undefined) {
            container = {};
            kinds[kind] = container;
            // self-access: this.<kind>.x resolves to this same container via the context prototype chain
            setModuleContext(module, { [kind]: container });
            // CLOSED NAMESPACE: NO loader kind carries a global ß.<kind>[module] mirror. Cross-module
            // access is this.ingress(...); self/kernel/data-driven access is getModuleContext /
            // getModuleExports / resolveRunner / listSurface. The top-level ß.run/fun/store/rpc/aid
            // objects still exist (core-loaded) but hold no per-module buckets (ß.rpc keeps only its
            // non-enumerable _metrics). The Registry is the single source of truth.
        }
        // Warn on a CROSS-VARIANT name collision: registerExports merges
        // each variant's table (run/ then run@servers/, …) into one shared container, so
        // a same-named key from a later variant would silently overwrite the earlier one.
        // The per-loader (fun/run/store) checks only see a single processFiles batch —
        // this Object.assign is the merge point that spans variants, so the check belongs
        // here too. Boot-time, once per collision; log-and-continue (never drop silently).
        for (const name of Object.keys(table)) {
            if (name in container) (ß.err || print.error)("registerExports: " + kind + " name collision on '" + name + "' in module '" + module + "' — a later variant overwrites an earlier registration");
        }
        Object.assign(container, table);
        return container;
    }

    // The observed lookups of a selftest observation (ß.selftest.observer): resolveModule, this one and resolveRunner.
    function getModuleExports(module, kind) {
        ß.selftest?.observer?.active?.lookup("exports", module, ModuleContext.get(module));
        const kinds = Registry.get(module);
        if (kinds === undefined) return undefined;
        return kind === undefined ? kinds : kinds[kind];
    }

    // resolveRunner is the privileged, data-driven resolver: it returns the wrapper for a
    // (loader, module, name) reached from runtime data rather than a static address — the RPC
    // inbound dispatcher (a target named on the wire), pattern dispatch (ß.run[pattern]), and
    // aid execution (module+name from a tool-call payload). `thread` selects an rpc fanout's
    // per-thread accessor. This is NOT a business edge (no caller, no ingress declaration), so
    // it deliberately bypasses the pyramid — it is framework kernel surface. Replaces the
    // global computed-index reads (ß[loader]?.[module]?.[name]?.[thread]) once the global
    // mirror is removed; reads the Registry directly.
    function resolveRunner(loader, module, name, thread) {
        const container = getModuleExports(module, loader);
        if (container === null || container === undefined) return undefined;
        const entry = container[name];
        if (entry === null || entry === undefined) {
            ß.selftest?.observer?.active?.lookup("resolve", loader + ":" + module + "/" + name, undefined);
            return undefined;
        }
        return thread !== null && thread !== undefined ? entry[thread] : entry;
    }

    // listSurface enumerates a kind across all modules — the privileged enumerator for the AI
    // tool catalog (ß.aid) consumed by getFunctionTools / MCP tools-list / assistant sidebar.
    // value carries the wrapper (aid runners expose category/description/scope/inputSchema).
    function listSurface(kind) {
        const out = [];
        for (const [module, kinds] of Registry) {
            const container = kinds[kind];
            if (container === null || container === undefined) continue;
            for (const name of Object.keys(container)) out.push({ module, name, value: container[name] });
        }
        return out;
    }

    // listRelations returns functions with a descriptive name
    function listRelations() {
        return Array.from(ModuleRelations.keys())
            .sort()
            .map((key) => {
                const fn = function () {
                    return ModuleRelations.get(key);
                };
                Object.defineProperty(fn, "name", { value: key });
                return fn;
            });
    }

    function sealRelations() {
        sealed = true;
    }

    function setCommonContextFunction(fn) {
        ModuleFunctions.set(fn.name, fn);
    }

    // ── ß.module: returns an inert MARKER for a module by name — `ß.module.xyz` / `ß.module("xyz")`.
    // A marker carries only identity (its [β] resource getter) and NO capabilities (no run/fun/
    // store/…), so holding one cannot reach a peer's internals: ß.module is a referenceable
    // namespace, not an escape hatch. The only way to turn a marker into a usable, gated context
    // is this.ingress(marker) (see resolveModule), which carries caller identity and records the
    // edge. Markers are frozen and cached so ß.module.xyz === ß.module.xyz. Existence is NOT
    // checked here (lenient) — ingress validates the module on resolve.
    const moduleMarkers = new Map();
    function moduleMarker(name) {
        let marker = moduleMarkers.get(name);
        if (marker === undefined) {
            marker = Object.freeze({ [β]: () => ({ module: name }), toString: () => name });
            moduleMarkers.set(name, marker);
        }
        return marker;
    }
    ß.module = new Proxy((name) => moduleMarker(name), {
        get(fn, prop, receiver) {
            if (typeof prop === "symbol" || prop === "then" || prop === "catch" || prop === "finally" || prop in fn) {
                return Reflect.get(fn, prop, receiver);
            }
            return moduleMarker(prop);
        },
    });

    ß.modules = () => {
        return listModules();
    };

    return {
        loadRepositories,
        //loadModuleCollection,
        //loadModule,

        getModuleContextForResource,
        setModuleContext,
        registerModuleLoader,
        setCommonContextFunction,
        registerExports,
        getModuleExports,
        resolveRunner,
        listSurface,

        // The v1 aid release profile, read-only: the shipping allowlist enforced by
        // registerExports and the declared withholdings. Exposed so a selftest can assert the
        // registry against the profile without importing a core file across the module boundary.
        shippingAidIdentities,
        withheldAidIdentities,
        withheldAidModules,
        aidReleaseDenial,
        // The declared ARGUMENT NAMES of a withheld identity whose file loaded on this
        // thread — a fresh copy, never the schema object, and never the runner. `null` when
        // the aid declares no properties; `undefined` when its module did not load here.
        withheldAidDeclaration: (module, name) => {
            const declared = WithheldAidDeclarations.get(String(module) + "." + String(name));
            return declared === undefined ? undefined : declared === null ? null : [...declared];
        },

        listModules,
        getModuleContext,
        listRelations,
        sealRelations,

        // Modules skipped by @dev/@prod module-folder targeting this run (identity dirs).
        getGatedModules: () => GatedModules.slice(),

        // Migration modules (see DeferredModules): the runner sets the selector, thread.mjs loads the selected ones,
        // and the listing reads every deferred module, loaded or not.
        setDeferredModuleSelector: (fn) => {
            deferredSelector = fn;
        },
        loadDeferredModules,
        getDeferredModules: () => DeferredModules.map((entry) => ({ ...entry })),
    };
}
