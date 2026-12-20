// @DOC Loads thread definitions and provides registry
/* @DOC
## Thread Initialization
Loads thread definitions from `threads.mjs` files and provides thread registry.

### Thread Registry
- `ß.thread()` - Get current thread config
- `ß.thread(name)` - Get specific thread config
- `ß.thread.list()` - List all thread names

### Port Registry
Server-thread ports are allocated by the MASTER before the first fork and
arrive in the init payload as `b.PORTS` (see `core/instance.mjs` for the
fixed-vs-dynamic rule). They are applied over the threads' declared values
here, so every `roles.servers.port` reader — the bind site, the proxy's
upstream, the boot line, the selftests — sees the real port with no change of
its own. `thread:ports` updates the map when a thread had to re-acquire.

- `ß.thread.port(name)` - current port of a thread, no clone
- `ß.thread.setPort(name, port)` - record a locally-acquired port
- `ß.thread.configuredPort(name, declared)` - the `PORT_<NAME>` per-instance channel, for any listener
- `ß.thread.listenerPort(name, declared)` - the port the master resolved for a listener that is not a thread
- `ß.thread.readyAtFork()` - threads the master had already seen ready when this one was forked
- `ß.thread.persona()` - the application thread this process serves (a persona thread's persona, else `ß.THREAD`)
- `ß.thread.overlay()` - a persona thread's source overlay directory, or null (core/thread-persona.mjs)
- `ß.thread.copies()` - a persona thread's copies root for applied channel handlers, or null (core/thread-persona.mjs)
- `ß.thread.source()` - a persona thread's source root its application collections load from, or null (core/thread-persona.mjs)
- `ß.thread.resolutions()` - the files a persona thread's resolve hook resolved (`has(realPath)`, `flush(ms)`), or null without the hook
- `ß.thread.foreignTarget(relpath)` - the thread a collection file is provably targeted at when that is not this one or its persona, else null

### Peer readiness
The master publishes a snapshot `{ at, ready, running: { thread: forkedAt } }` whenever a thread is forked, becomes
ready or ends (`core/thread-supervisor.mjs`, "Readiness snapshots"); this thread asks for one as soon as its handler
exists, so nothing published before that is missed.

- `ß.thread.status(name)` - `ready`, `starting` (has a process, not ready yet), `stopped` (no process) or `unknown`
  (no snapshot received yet). This thread's own status is its `ß.READY`: `starting` while booting, `stopped` once leaving.
- `ß.thread.readiness()` - the last snapshot, or null
- `ß.thread.readinessChange()` - a promise of the next snapshot
- `ß.thread.requestReadiness()` - ask the master for a fresh snapshot (one request in flight); a promise of it

### Role-based Directory Loading
`ß.thread.loadTargetDirectories(base)` returns directories to scan based on thread roles:
- `base/` - Always included
- `base@threadname/` - Thread-specific
- `base@role/` - Role-specific (e.g., `run@servers/`)
- `base@role.property:value/` - Role property specific

### The files of a wired directory
`ß.thread.loadTargetFiles(directory)` lists the code files of one such directory, parsed, in name order:
`[{ file, name, suffix, dotted }]`. Every directory loader reads its files through it, so "which files are
code, in what order, and what is the name" has one answer.
*/

import importFile from "./import.mjs";
import { classifyPort, configuredPort, hasPublicListener, reacquirePort } from "./instance.mjs";
import { DATABASE_BACKUP_FAILED, NO_RESTART_EXIT_CODES, TASK_FAILED } from "./exit-codes.mjs";
import { loadTargetFiles } from "./target-files.mjs";
import { threadMode } from "./unit-mode.mjs";
import { foreignThreadTarget, personaSuffixApplies, preparePersona } from "./thread-persona.mjs";

export default async function (b = {}) {
    const threads = {};

    for (const thread of Object.keys(b.THREADS)) {
        const { repository, collection, module, file } = b.THREADS[thread];
        const context = { repository, collection, module, file };
        const exports = await importFile.call(context, repository, collection, module, file);
        const results = (await exports.default.call(context, b)) || {};
        Object.assign(threads, results);
    }

    // The master's authoritative port map, applied over the declared values.
    // Delivered at EVERY fork (initial wave, crash respawn, single-thread
    // restart), so a thread that starts long after its siblings are ready has
    // their current ports from its first instruction — the ready broadcast is
    // an update, never the only source.
    // A persona thread (core/thread-persona.mjs) takes its persona's roles here, before anything reads them.
    const { persona, overlay, copies, source, resolutions } = await preparePersona(threads, b.THREAD, b.THREAD_ARGS, {
        acquire: (host) => reacquirePort({ reserved: new Set(b.RESERVED || []), host }),
        repositories: b.REPOSITORIES || [b.CWD],
        runtime: b.RUNTIME,
    });
    // A persona thread has no servers role outside its own process, so its port is kept apart and read through
    // ß.thread.port() only; in its own process its port is the one it acquired, never an older master value.
    const personaPorts = {};
    function applyPorts(ports = {}) {
        for (const [name, port] of Object.entries(ports)) {
            if (typeof port !== "number" || (name === b.THREAD && persona)) continue;
            if (threads[name]?.roles?.servers) threads[name].roles.servers.port = port;
            else if (threads[name]?.persona !== undefined) personaPorts[name] = port;
        }
    }
    applyPorts(b.PORTS);

    ß.thread = (i = ß.THREAD) => structuredClone(threads[i]);
    ß.thread.list = () => Object.keys(threads);

    // Live port accessor — no structuredClone, so proxy-hot paths can read it
    // per request and never hold a stale copy.
    ß.thread.port = (i = ß.THREAD) => threads[i]?.roles?.servers?.port ?? personaPorts[i];

    // The application thread this process serves (its persona), or its own name; its source overlay, copies root and
    // source root or null. core/module-manager.mjs reads the source root before any collection loads.
    ß.thread.persona = () => persona ?? ß.THREAD;
    ß.thread.overlay = () => overlay;
    ß.thread.copies = () => copies;
    ß.thread.source = () => source;
    ß.thread.resolutions = () => resolutions;
    ß.thread.foreignTarget = (relpath) =>
        foreignThreadTarget(relpath, { self: ß.THREAD, persona, threadNames: Object.keys(threads), roles: Object.keys(threads[ß.THREAD]?.roles || {}) });

    // Recorded by the binder when it had to re-acquire; the value then travels
    // to the master on thread:ready and back out to every sibling.
    ß.thread.setPort = function setPort(thread, port) {
        if (threads[thread]?.roles?.servers) threads[thread].roles.servers.port = port;
    };

    // Registered HERE, in core, before any module loads — a thread whose
    // modules load after a sibling's ready event would otherwise miss the
    // update entirely (the child dispatcher drops commands with no handler).
    // A distinct command from thread:ready, because ß.on holds one handler per
    // command and the proxy owns thread:ready.
    ß.on("thread:ports", ({ ports } = {}) => applyPorts(ports));

    // Peer readiness ("Peer readiness" above). Registered here, before any module loads, as thread:ports. The
    // snapshot is the master's whole truth at `at` and IPC from the master is FIFO, so the last one received wins.
    let readiness = null;
    let waiters = [];
    let requested = null;
    ß.on("thread:readiness", (snapshot = {}) => {
        if (typeof snapshot.at !== "bigint") return;
        readiness = Object.freeze({ at: snapshot.at, ready: [...(snapshot.ready || [])], running: Object.freeze({ ...snapshot.running }) });
        requested = null;
        const resolved = waiters;
        waiters = [];
        for (const resolve of resolved) resolve(readiness);
    });
    ß.thread.readiness = () => readiness;
    ß.thread.readinessChange = () => new Promise((resolve) => waiters.push(resolve));
    ß.thread.requestReadiness = function requestReadiness() {
        if (requested) return requested;
        requested = ß.thread.readinessChange();
        // A thread started outside the starter has no IPC channel: nothing will answer, the promise stays pending.
        if (typeof process.send === "function") {
            try {
                process.send({ emitter: "master", command: "thread:readiness" });
            } catch {
                /* the channel is closing: this thread is leaving */
            }
        }
        return requested;
    };
    ß.thread.status = function status(name = ß.THREAD) {
        if (name === ß.THREAD) {
            if (ß.READY === true) return "ready";
            return (ß.shutdown?.state?.() || "running") === "running" ? "starting" : "stopped";
        }
        if (readiness === null) return "unknown";
        if (!Object.hasOwn(readiness.running, name)) return "stopped";
        return readiness.ready.includes(name) ? "ready" : "starting";
    };
    ß.thread.requestReadiness();

    // The fixed-vs-dynamic RULE, exposed to the bind site so no module has to
    // re-derive it. See core/instance.mjs for the rule itself. The topology is
    // read from the SAME registry the master allocated against, so the bind
    // site's answer cannot disagree with the allocator's: without a proxy an
    // https thread is the direct public entry and must fail loudly on a clash
    // rather than relocate (@fastify-modules/fastify/module@servers.mjs).
    ß.thread.portClass = (i = ß.THREAD) => classifyPort(threads[i], { proxied: hasPublicListener(threads) });

    // The per-instance PORT_<NAME> channel, for ANY listener — including one
    // the registry cannot see.
    ß.thread.configuredPort = (name, declared) => configuredPort(name, declared, { config: ß, env: process.env });

    // The port the MASTER resolved for a listener that is not a server thread,
    // from that module's `listeners.mjs` and the PORT_<NAME> channel. Binding
    // this value is what makes the reservation true: the master owns the port
    // before any dynamic allocation runs, and the listener cannot arrive at a
    // different number. Falls back to the local resolution when there is no
    // master payload at all (a thread started outside the starter), so the
    // listener still comes up.
    ß.thread.listenerPort = (name, declared) => {
        const resolved = b.LISTENERS?.[name];
        if (typeof resolved === "number") return resolved;
        return configuredPort(name, declared, { config: ß, env: process.env });
    };

    // Which threads the master had already seen ready when this thread was
    // forked. A thread restarted ALONE missed every ready event that fired
    // before it existed; without this the proxy would hold requests for
    // backends that have been serving for hours.
    ß.thread.readyAtFork = () => [...(b.READY_THREADS || [])];

    // Re-acquire after losing the bind race with a co-hosted instance. The
    // master's probe and this thread's bind are not one atomic step, so a
    // sibling instance can take the port in between. Reserved ports (public
    // entry, Vite, every fixed listener) are excluded exactly as they were in
    // the master's own allocation — the exclusion set travels in the init
    // payload, so it is settled before any backend binds.
    ß.thread.acquirePort = (host) => reacquirePort({ reserved: new Set(b.RESERVED || []), host });

    // Ask the master process to cleanly respawn a thread (defaults to this
    // one). The exit is intentional: no crash backoff, no essential shutdown.
    ß.thread.restart = function restart(thread = ß.THREAD) {
        if (!threads[thread]) throw ß.err("Unknown thread:", thread);
        process.send({ emitter: "master", command: "thread:restart", argument: { thread } });
    };

    // On-demand start and stop for lifecycle:"manual" threads.
    ß.thread.start = function start(thread, args) {
        if (!threads[thread]) throw ß.err("Unknown thread:", thread);
        if (threads[thread].lifecycle !== "manual") throw ß.err("Not a manual thread:", thread);
        process.send({ emitter: "master", command: "thread:start", argument: { thread, args } });
    };
    ß.thread.stop = function stop(thread = ß.THREAD) {
        if (!threads[thread]) throw ß.err("Unknown thread:", thread);
        if (threads[thread].lifecycle !== "manual") throw ß.err("Not a manual thread:", thread);
        process.send({ emitter: "master", command: "thread:stop", argument: { thread } });
    };

    // Ask the master to stop the WHOLE application with a no-restart exit code
    // (core/exit-codes.sh). The master runs its ordinary graceful shutdown and the
    // launcher exits with the same code; the unit's RestartPreventExitStatus= keeps
    // systemd from starting it again. The master refuses any other code.
    ß.thread.stopApplication = function stopApplication(code, reason) {
        process.send({ emitter: "master", command: "application:stop", argument: { code, reason, thread: ß.THREAD } });
    };
    // The codes a module may use, published here so module code needs no core import. The first two are for
    // stopApplication; TASK_FAILED is what a task passes to process.exit after reporting a failure verdict.
    ß.thread.EXIT_CODES = Object.freeze({ DATABASE_BACKUP_FAILED, noRestart: NO_RESTART_EXIT_CODES, TASK_FAILED });

    // A file/directory @<suffix> targets a thread, a role, or a run MODE. dev/prod are
    // mode tokens (matched against the run mode); everything else is a thread name. This
    // resolves a single file-level suffix the same way the loaders already resolve @thread
    // — the addition is that "dev"/"prod" gate on the run mode instead of a thread name.
    // The mode is asked of core/unit-mode.mjs (threadMode), not of ß.DEV/ß.PROD: this is called
    // while @boilerplate-general itself loads, for modules that sort before the constants.
    ß.thread.fileSuffixApplies = function fileSuffixApplies(suffix) {
        if (suffix === undefined || suffix === "") return true;
        if (suffix === "dev") return threadMode() === "development";
        if (suffix === "prod") return threadMode() === "production";
        return personaSuffixApplies(suffix, ß.THREAD, persona);
    };

    // The files of one wired directory (core/target-files.mjs): the listing every directory loader reads.
    ß.thread.loadTargetFiles = loadTargetFiles;

    ß.thread.loadTargetDirectories = function loadTargetDirectories(base = "") {
        const targets = new Set();
        targets.add(base);
        targets.add(base + "@" + ß.THREAD);
        if (persona) targets.add(base + "@" + persona);

        // Mode-targeted directories (run@dev/, hooks@prod/, …) — parallel to the thread/role
        // variants below, gated on the run mode.
        targets.add(base + (threadMode() === "production" ? "@prod" : "@dev"));

        for (const role of Object.keys(threads[ß.THREAD]?.roles || {})) {
            targets.add(base + "@" + role);
            for (const roleProp of Object.keys(threads[ß.THREAD].roles[role])) {
                const value = threads[ß.THREAD].roles[role][roleProp];
                if (["string", "number", "boolean"].includes(typeof value)) targets.add(base + "@" + role + "." + roleProp + ":" + String(value));
            }
        }

        return {
            targets,
            implement: async function loadTargetDirectoriesIterator(fn = () => {}) {
                for (const target of targets) await fn(target);
            },
        };
    };
}
