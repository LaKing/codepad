// @DOC Persona threads: a manual thread declared `persona: "launch"` takes the roles and file targeting of the build thread named in its launch arguments, under its own name, on a loopback port
/* @DOC
## Persona threads

A thread definition with `persona: "launch"` is a role-less manual thread in every process but its own. When it is
launched with `THREAD_ARGS.persona = "<build thread>"`, its own process (`core/init-threads.mjs`) copies that thread's
roles onto it and loads every file targeted at the persona (`@<persona>` files and directories, `module@<persona>.mjs`)
as well as its own. Its `ß.THREAD` stays its own name: IPC, RPC transports, ports and the master's bookkeeping are
keyed by it, and a second process under a deployed thread's name would collide with that thread.

`ß.thread.persona()` answers which application thread this process serves (its own name when it has no persona).
Code that means "the application thread I serve" (thread-access permissions, the session cookie domain, the index
title) reads it; code that means "this process" keeps `ß.THREAD`.

Invariants, enforced here: the persona is a non-manual thread with a frontend build (`roles.servers.build`) and is not
itself a persona thread; the persona thread listens on 127.0.0.1 only, whatever host the persona's roles carry, so
nothing reaches it except through a local gateway (@vue-modules/vite-hmr). Other processes never see a servers role
on it, so the proxy, the builder, CORS and every `roles.servers` enumeration leave it out.

A persona thread may also be launched with `THREAD_ARGS.overlay`: a directory laid out `<collection>/<module>/<dir>`
whose files loaders that support overlays read in preference to the deployed ones (channelio's channel handlers). An
import made by an overlay file resolves as if the file sat at its deployed path (`core/overlay-resolve-hooks.mjs`).
With `THREAD_ARGS.copies` it also gets a copies root (`ß.thread.copies()`), created at boot: channelio's apply
writes each attempt's handler copies below it, and their imports resolve the same way.

With `THREAD_ARGS.source` (the vite-hmr session backend's developer tool, not a general loader) it loads its
application collections from a source root (`ß.thread.source()`): a directory holding exactly the deployment's
application collections, laid out as in the instance root. Their loaders, `this.import`, their `../include/` imports
and the overlay and copies files of those collections resolve inside the root; a bare package import of a root file
resolves as if the file sat at the same relative path in the repository that deploys its collection, so packages are
always the deployed ones. The `@` collections, the core and the master's discovery stay deployed. Unusual roots, a
split collection among them, are refused at boot, with the path named (`core/source-root.mjs`); the vite-hmr session
refuses a root on the allow list it builds for Vite (@vue-modules/vite-hmr include/prepare.mjs refuseSourceOverlap),
since that list needs loaded modules. With `THREAD_ARGS.generation === true` the root is a staged backend source
generation and is refused without its completion marker (`GENERATION_MARKER`) or when its session's pointer file
`current`, beside the slot folders, does not name it. Without a source root none of this
code runs.

Whenever the resolve hook is registered, it also reports every file it resolved (`ß.thread.resolutions()`:
`has(realPath)` and `flush(ms)`). That is what the process has loaded or tried to load since the hook was registered:
static imports at once, a dynamic import only once it ran. Imports made before the hook (the core, `threads.mjs`)
are not seen. The vite-hmr apply classifies its unsupported changes with it (@vue-modules/vite-hmr
include/unsupportedClasses.mjs), together with `ß.thread.foreignTarget(relpath)`, which names the thread a file is
provably targeted at when that is neither this process nor its persona.
*/

import fs from "node:fs";
import { register } from "node:module";
import { MessageChannel } from "node:worker_threads";
import { collectionsOf, collectionTable, prepareSource } from "./source-root.mjs";

// core/module-manager.mjs and thread.mjs reach these here, beside the rest of the persona surface; the vite-hmr staging
// runs the launch's own validation through ß.THREAD_PERSONA (thread.mjs).
export { collectionTable, GENERATION_MARKER, prepareSource, sourceRepositoryDirs } from "./source-root.mjs";

export const LOOPBACK = "127.0.0.1";

// For the tester's child process that runs preparePersona with the real hook (a selftest may not import core).
export const MODULE_URL = import.meta.url;

// The copies root, created and resolved before any hook is registered: a launch that cannot have one fails its boot
// with the path named, and no persona process runs without the root its applies write to.
function prepareCopies(self, dir) {
    try {
        fs.mkdirSync(dir, { recursive: true });
        return fs.realpathSync(dir);
    } catch (err) {
        throw new Error(`persona thread "${self}": backend copies root ${dir} could not be prepared: ${err.message}`, { cause: err });
    }
}

// core/init-threads.mjs, in every thread: the persona, overlay, copies root and source root of THIS process, all null
// for an ordinary thread. acquire(host) returns a free, non-reserved port. repositories: the instance's repositories,
// whose collection directories an overlay file's deployed path is computed from (no module is loaded yet at this
// point). runtime: ß.RUNTIME of the init payload, read only for a source root's checks.
// THREAD_ARGS.copies (@vue-modules/vite-hmr include/session.mjs launchArgs): where channelio's apply writes the
// per-attempt handler copies it imports (include/handlerGenerations.mjs); they resolve like overlay files.
// `register` is node:module's, replaceable only by the tester's selftest.
// The receiving side of the resolve hook's reports (core/overlay-resolve-hooks.mjs): `observer` goes into the hook's
// data and transferList, `resolutions` stays here. Mechanism: the port is FIFO, so once the hook answered a flush every
// path it posted before has arrived. Unref'd: it never keeps the process alive. A flush that gets no answer within `ms`
// resolves anyway; a caller then sees fewer paths, never more.
export function observeResolutions() {
    const { port1, port2 } = new MessageChannel();
    const seen = new Set();
    let waiting = [];
    port1.on("message", (message) => {
        if (message === "flushed") {
            const done = waiting;
            waiting = [];
            for (const resolve of done) resolve();
        } else if (typeof message === "string") seen.add(message);
    });
    port1.unref();
    const flush = (ms = 1000) =>
        new Promise((resolve) => {
            const timer = setTimeout(resolve, ms);
            waiting.push(() => resolve(clearTimeout(timer)));
            port1.postMessage("flush");
        });
    return { observer: port2, resolutions: Object.freeze({ has: (file) => seen.has(file), flush }) };
}

// registerHooks with the observer port added to the hook data; returns the resolutions the hook reports to.
function registerObserved(registerHooks, data) {
    const { observer, resolutions } = observeResolutions();
    registerHooks(new URL("./overlay-resolve-hooks.mjs", import.meta.url), { data: { ...data, observer }, transferList: [observer] });
    return resolutions;
}

export async function preparePersona(threads, self, args, { acquire, repositories = [], runtime, register: registerHooks = register }) {
    if (threads[self]?.persona !== "launch") return { persona: null, overlay: null, copies: null, source: null, resolutions: null };
    const port = await acquire(LOOPBACK);
    if (port === null) throw new Error(`persona thread "${self}": no free loopback port`);
    const persona = applyPersona(threads, self, args, { port });
    const copies = typeof args?.copies === "string" && args.copies !== "" ? prepareCopies(self, args.copies) : null;
    // Real path: Node names an imported module by its real path, and that is the parent URL the resolve hook compares.
    const overlay = typeof args?.overlay === "string" && args.overlay !== "" ? fs.realpathSync(args.overlay) : null;
    if (typeof args?.source === "string" && args.source !== "")
        return prepareSourced(self, { persona, overlay, copies, source: args.source, generation: args.generation === true, repositories, runtime, registerHooks });
    const collections = {};
    for (const repository of overlay || copies ? repositories : []) for (const name of fs.readdirSync(repository)) collections[name] ??= repository;
    const resolutions = overlay || copies ? registerObserved(registerHooks, { overlayRoot: overlay, copiesRoot: copies, roots: collections }) : null;
    return { persona, overlay, copies, source: null, resolutions };
}

// A launch with a source root: validated before any hook. The deployed collection table is built here, once, and
// handed to the validation and the hook. roots sends the overlay and copies files of the root's collections into the
// root; packageRoots (each collection's deployed repository; the root's collections have exactly one) is where their
// package imports resolve.
function prepareSourced(self, { persona, overlay, copies, source, generation, repositories, runtime, registerHooks }) {
    const table = collectionTable(repositories);
    const root = prepareSource(self, source, { table, runtime, overlay, generation });
    const packageRoots = Object.fromEntries(Object.entries(table).map(([name, holders]) => [name, holders[0]]));
    const roots = { ...packageRoots };
    for (const name of collectionsOf(root)) roots[name] = root;
    const resolutions = registerObserved(registerHooks, { overlayRoot: overlay, copiesRoot: copies, roots, sourceRoot: root, packageRoots });
    return { persona, overlay, copies, source: root, resolutions };
}

// Throws with the reason when the launch arguments do not name an acceptable persona. Mutates threads[self] in place:
// the persona's roles, deep-copied, with the given port and the loopback host. Returns the persona name, or null for a
// thread that is not a persona thread.
export function applyPersona(threads, self, args, { port } = {}) {
    const own = threads[self];
    if (own?.persona !== "launch") return null;
    const name = args?.persona;
    if (typeof name !== "string" || name === "") throw new Error(`persona thread "${self}" was launched without THREAD_ARGS.persona`);
    const target = threads[name];
    if (!target) throw new Error(`persona thread "${self}": unknown persona "${name}"`);
    if (name === self || target.persona !== undefined) throw new Error(`persona thread "${self}": "${name}" is a persona thread itself`);
    if (target.lifecycle === "manual") throw new Error(`persona thread "${self}": "${name}" is a manual thread`);
    if (!target.roles?.servers?.build) throw new Error(`persona thread "${self}": "${name}" serves no frontend build (roles.servers.build)`);
    own.roles = structuredClone(target.roles);
    own.roles.servers.port = port;
    own.roles.servers.host = LOOPBACK;
    return name;
}

// A file or directory suffix targets this process when it names its own thread or its persona.
export function personaSuffixApplies(suffix, self, persona) {
    return suffix === self || (typeof persona === "string" && persona !== "" && suffix === persona);
}

// The bases the directory loaders call ß.thread.loadTargetDirectories with (core/init-threads.mjs). Keep in step.
const WIRED = new Set(["aid", "commands", "config", "fun", "hooks", "probe", "rpc", "run", "selftest", "store"]);

// The thread that `relpath` (`<collection>/<module>/…`) is provably targeted at when that is neither `self` nor
// `persona`, else null. Only the places the loaders read a suffix from count as proof: the collection name
// (`name@<thread>-modules`), `module@<thread>.mjs`, a wired loader directory directly below the module (`run@<thread>/`)
// and a file directly in it. A suffix anywhere else (an include/ subfolder, for example) is imported by path, not
// targeted, and proves nothing. Mode tokens, role names of `self` and unknown names prove nothing either.
export function foreignThreadTarget(relpath, { self, persona, threadNames = [], roles = [] } = {}) {
    const segments = String(relpath).split("/");
    const suffixes = [];
    const collection = /^(.+?)-(general|loaders|modules)$/.exec(segments[0] ?? "");
    const at = collection ? collection[1].indexOf("@", 1) : -1;
    if (at !== -1) suffixes.push(collection[1].slice(at + 1));
    const fileSuffix = (name) => name.split(".")[0].split("@")[1];
    if (segments.length === 3 && fileSuffix(segments[2]) !== undefined && segments[2].split("@")[0] === "module") suffixes.push(fileSuffix(segments[2]));
    const [base, dirSuffix] = (segments[2] ?? "").split("@");
    if (segments.length >= 4 && WIRED.has(base)) {
        if (dirSuffix !== undefined) suffixes.push(dirSuffix);
        if (segments.length === 4) suffixes.push(fileSuffix(segments[3]));
    }
    const names = new Set(threadNames);
    return suffixes.find((s) => typeof s === "string" && names.has(s) && !roles.includes(s) && !personaSuffixApplies(s, self, persona)) ?? null;
}

// The part of `file` (a URL pathname) below directory `root`, or null when it is not below it.
function below(file, root) {
    if (typeof root !== "string" || root === "") return null;
    const base = new URL(root.endsWith("/") ? root : root + "/", "file:///").pathname;
    return file.startsWith(base) ? file.slice(base.length) : null;
}

// The deployed counterpart of a file URL under the overlay root: <overlayRoot>/<collection>/<rest> becomes
// <roots[collection]>/<collection>/<rest>; under the copies root, <copiesRoot>/<attempt>/<collection>/<rest> maps the
// same way. Null when the URL is under neither or its collection is unknown.
export function mapOverlayParent(url, { overlayRoot, copiesRoot, roots = {} } = {}) {
    if (typeof url !== "string" || !url.startsWith("file://")) return null;
    const file = new URL(url).pathname;
    const copy = below(file, copiesRoot);
    const rest = below(file, overlayRoot) ?? (copy !== null && copy.includes("/") ? copy.slice(copy.indexOf("/") + 1) : null);
    if (rest === null) return null;
    const collection = rest.split("/")[0];
    const root = roots[collection];
    if (!collection || typeof root !== "string" || rest === collection) return null;
    return new URL("file://" + (root.endsWith("/") ? root : root + "/") + rest).href;
}

// A specifier Node resolves through node_modules or package imports: not relative, not absolute, not a URL.
export function isPackageSpecifier(specifier) {
    return typeof specifier === "string" && !/^(\.\.?(\/|$)|\/|[a-zA-Z][a-zA-Z0-9+.-]*:)/.test(specifier);
}

// <sourceRoot>/<collection>/<rest> as <packageRoots[collection]>/<collection>/<rest>: the same relative path in the
// repository that deploys the collection. Null when the URL is not below the source root. The root and its collection
// names hold only path-safe characters (core/source-root.mjs), so plain string joins are exact.
export function mapSourceParent(url, { sourceRoot, packageRoots = {} } = {}) {
    if (typeof url !== "string" || !url.startsWith("file://")) return null;
    const rest = below(new URL(url).pathname, sourceRoot);
    const root = rest === null ? undefined : packageRoots[rest.split("/")[0]];
    if (typeof root !== "string" || !rest.includes("/")) return null;
    return new URL("file://" + (root.endsWith("/") ? root : root + "/") + rest).href;
}

// core/overlay-resolve-hooks.mjs: the parent URL `specifier` is resolved against, or null for the parent as given.
// Without a source root this is mapOverlayParent alone, as it always was. With one, a package import of a file that
// stands under the root (directly, or as an overlay or copies file mapped there) resolves from the deployed path.
export function resolveParent(specifier, parentURL, options = {}) {
    const overlaid = mapOverlayParent(parentURL, options);
    if (!options.sourceRoot || !isPackageSpecifier(specifier)) return overlaid;
    return mapSourceParent(overlaid ?? parentURL, options) ?? overlaid;
}
