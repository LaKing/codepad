// @DOC Loads remote procedure call handlers from rpc/ directories and builds each module's per-thread accessors
/* @DOC
## RPC Loader
Loads remote procedure call handlers from `rpc/` directories.

### File Convention
- `rpc/method.mjs` → Runs on all threads, results merged
- `rpc/method@admin.mjs` → Only runs on admin thread
- `rpc/method@servers.mjs` → Runs on all threads with `servers` role
- A directory variant (`rpc@dev/`, `rpc@servers/`, `rpc@admin/`) narrows every file in it to the threads
  that load that directory: only they hold the accessor, and only they are called.

### Calling Pattern
- `this.ingress(ß.module.module).rpc.method()` → Calls all threads
- `this.ingress(ß.module.module).rpc.method.admin()` → Calls only admin thread
- `this.ingress(ß.module.module).rpc.method[ß.THREAD]()` → Calls local thread
- `this.ingress(ß.module.module).rpc.method.admin.timeout(ms)()` → Same targeted call with the CALLER's
  own deadline instead of the global one (`rpc/config/limits.mjs`), for work that
  is long by contract. It binds a new accessor, so the shared one is unaffected;
  a non-finite or non-positive `ms` falls back to the configured deadline. On a
  LOCAL call it is a no-op — a direct invocation has no transport deadline to
  budget — so a caller need not know whether the target is its own thread.
- `this.ingress(ß.module.module).rpc.method.withStub(stub, body)` → Within `body`'s own async
  context every accessor of `method` answers `stub(thread, ...args)` (`thread` null for the
  aggregate call); everywhere else the real one runs. For selftests: never reassign an accessor.

### Transport
Uses ZeroMQ via Unix sockets in `runtime/processes/sockets/` for IPC.
*/

import path from "node:path";
import protocol, { getMetrics } from "./include/protocol.mjs";
import { localRunner, remoteRunner } from "./include/runners.mjs";
import { stubbable, withStub } from "./include/rpc-stubs.mjs";
import { aggregateFanout, fanoutVerdict } from "./include/fanout.mjs";
import { closeTransports } from "./include/zeromq.mjs";
import { afterReceiveTurn, inboundTurn, replyFailureCode } from "./include/receiveTurn.mjs";
import { inboundTracker, lateReplySplit } from "./include/callTiming.mjs";

// Get all threads that match a target (thread name or role)
function getThreadsForTarget(target) {
    const allThreads = ß.thread.list();

    // If target is a specific thread name, return just that thread
    if (allThreads.includes(target)) return [target];

    // Otherwise, treat as role - find all threads with that role
    return allThreads.filter((threadName) => {
        const threadConfig = ß.thread(threadName);
        return threadConfig?.roles?.[target] !== undefined;
    });
}

// The threads that load one rpc directory: rpc/ and the mode variants load on every thread, rpc@<thread>/ on
// that thread, rpc@<role>/ and rpc@<role>.<property>:<value>/ on the threads holding it (the rule of
// ß.thread.loadTargetDirectories, read from the other side). A handler is called only where its file was loaded.
function getThreadsForDirectory(loader) {
    const at = loader.indexOf("@");
    const suffix = at === -1 ? "" : loader.slice(at + 1);
    if (suffix === "" || suffix === "dev" || suffix === "prod") return ß.thread.list();
    const dot = suffix.indexOf(".");
    if (dot === -1) return getThreadsForTarget(suffix);
    const role = suffix.slice(0, dot);
    const [property, value] = [suffix.slice(dot + 1, suffix.indexOf(":", dot)), suffix.slice(suffix.indexOf(":", dot) + 1)];
    return getThreadsForTarget(role).filter((threadName) => String(ß.thread(threadName).roles[role][property]) === value);
}

export default async function () {
    const Senders = await protocol("rpc");
    // The master's notice of EVERY thread exit (core/child-process-ipc.mjs) rejects the calls pending on that
    // incarnation. A command of its own and this its only handler: ß.on holds one handler per command, so hanging
    // this on thread:crashed would displace ipcThread's handler (and miss clean exits). Registered here, not in
    // protocol.mjs, which also runs under stub-ß fixtures without ß.on. Pinned by tester@dev rpc-target-exit (the
    // rejection) and thread-exit-single-subscriber (the only handler).
    ß.on("thread:process-exited", (exit) => Senders.peerExited(exit));
    // Shutdown: replies and inbound calls stay served through the
    // drain phase; the transports close only in the close phase. Both handlers
    // stay inside their handler budget and hand what they cut off back as
    // `pending`: the coordinator writes the one notice line naming it.
    ß.shutdown?.register("drain", "rpc", async ({ remainingMs }) => {
        const left = await Senders.drain(remainingMs());
        return { pending: left.pending };
    });
    ß.shutdown?.register("close", "rpc", async ({ remainingMs }) => {
        const { unflushed } = await closeTransports({ remainingMs: remainingMs() });
        return { pending: unflushed > 0 ? [unflushed + " reply/send(s) not flushed before the transports closed"] : [] };
    });

    // Process a group of files with the same base name (e.g., operation@servers.mjs, operation@worker.mjs)
    async function processFileGroup({ files, loader }) {
        const { repository, collection, module } = this;
        const context = this;

        const resource = (file) => ({ repository, collection, module, loader, file });
        const getLocalRunner = (file) => localRunner(context, resource(file));
        const getRemoteRunner = (file, remote) => remoteRunner(Senders, resource(file), remote);

        // Build thread-to-file mapping: which file handles which threads. Files come in name order
        // (ß.thread.loadTargetFiles), so `method@admin.mjs` is read after `method.mjs` and takes its thread.
        const audience = new Set(getThreadsForDirectory(loader));
        const threadToFile = new Map();
        for (const { file, suffix } of files) {
            // @dev / @prod mode-gated rpc file: skip it in the other mode; when it applies,
            // behave like an untargeted handler (registered on every thread of the directory).
            const mode = suffix === "dev" || suffix === "prod";
            if (mode && !ß.thread.fileSuffixApplies(suffix)) continue;
            const targetThreads = suffix && !mode ? getThreadsForTarget(suffix) : ß.thread.list();
            for (const thread of targetThreads) if (audience.has(thread)) threadToFile.set(thread, file);
        }

        // Check if current thread is a local target for any file
        const localFile = threadToFile.get(ß.THREAD);
        const isLocalTarget = localFile !== undefined;

        // Build the combined handler — aggregate fanout across every matching
        // thread. Best-effort: a single peer rejecting (transient absence,
        // restart, slow consumer) must NOT fail the whole fanout, because
        // these aggregate calls land on the user-facing save path. The
        // strict per-thread accessors below (.admin(), .worker(), …) stay
        // unchanged for callers that need targeted, fail-fast semantics.
        // Aggregate fanout excludes lifecycle "task" and "manual" threads (include/fanout.mjs). The strict
        // per-thread accessors (.builder(), .tester(), …) remain for intentional targeted calls.
        const aggregateLocal = isLocalTarget && ß.thread()?.lifecycle !== "task" && ß.thread()?.lifecycle !== "manual";
        const aggregate = aggregateFanout({ context, threadToFile, localFile, aggregateLocal, getLocalRunner, getRemoteRunner });

        // Every accessor of this rpc answers one context-scoped stub (include/rpc-stubs.mjs). withStub is not
        // enumerable: callers iterate the accessor's keys as thread names.
        const key = Symbol(module + "/" + loader + "/" + files[0].name);
        const o = stubbable(key, null, aggregate);
        Object.defineProperty(o, "withStub", { value: (stub, body) => withStub(key, stub, body) });

        // Add thread-specific accessors
        if (isLocalTarget) o[ß.THREAD] = stubbable(key, ß.THREAD, await getLocalRunner(localFile));
        const remotes = [...threadToFile.keys()].filter((i) => i !== ß.THREAD);
        for (const remote of remotes) o[remote] = stubbable(key, remote, getRemoteRunner(threadToFile.get(remote), remote));

        return o;
    }

    async function processFiles({ files, loader }) {
        const rpc = {};

        // Group files by base name
        const filesByName = new Map();
        for (const entry of files) {
            if (!filesByName.has(entry.name)) filesByName.set(entry.name, []);
            filesByName.get(entry.name).push(entry);
        }

        // Process each group
        for (const [name, groupFiles] of filesByName) {
            rpc[name] = await processFileGroup.call(this, { files: groupFiles, loader });
        }

        return rpc;
    }

    async function rpcModuleDirProcessor(loader) {
        if (!this.folders.includes(loader)) return;
        const module = this.module;

        const moduledir = path.join(this.repository, this.collection, this.module, loader);

        const rpc = await processFiles.call(this, { files: ß.thread.loadTargetFiles(moduledir), loader });

        ß.ModuleManager.registerExports(module, "rpc", rpc);
    }

    // Expose RPC metrics for operational visibility. ß.rpc._metrics()
    // returns a per-target snapshot: { target, pending, completed,
    // timeouts, lateReplies, lastLatencyMs, maxLatencyMs, avgRecentLatencyMs }
    // Names that start with "_" never collide with rpc/<module>/<name>
    // accessors (those are user modules under non-underscore names).
    if (!ß.rpc._metrics) {
        Object.defineProperty(ß.rpc, "_metrics", { value: getMetrics, configurable: true, enumerable: false });
    }

    ß.thread.loadTargetDirectories("rpc").implement((target) =>
        ß.ModuleManager.registerModuleLoader(
            target,
            async function rpcModuledirLoader() {
                await rpcModuleDirProcessor.call(this, target);
            },
            { requiresDirectory: true },
        ),
    );

    // The receive-turn ordering (include/receiveTurn.mjs), for the tester's selftest of it (a loader
    // module holds no selftest/: check-loader-selftest-dirs.mjs), and the protocol and transport files'
    // URLs, for its shutdown-child fixture, a child process with no ß. `getMetrics` is the same snapshot
    // as ß.rpc._metrics, for tester's rpc-slow-handler, which reads a late reply's timing split from it.
    // `inboundTracker`, `inboundTurn` and `lateReplySplit` are the call-timing parts protocol.mjs composes, for
    // tester's selftest@worker/rpc-queued-phases, which drives them through the three queue-wait phases.
    // `fanoutVerdict`, `fanoutURL` and `runnersURL` (include/fanout.mjs, include/runners.mjs) are for basedata's
    // selftest@worker/rpc-gated-fanout, which runs the real aggregate and local runner in its forked stand-in threads.
    return {
        fanoutVerdict,
        fanoutURL: new URL("./include/fanout.mjs", import.meta.url).href,
        runnersURL: new URL("./include/runners.mjs", import.meta.url).href,
        afterReceiveTurn,
        inboundTurn,
        inboundTracker,
        lateReplySplit,
        replyFailureCode,
        getMetrics,
        protocolURL: new URL("./include/protocol.mjs", import.meta.url).href,
        zeromqURL: new URL("./include/zeromq.mjs", import.meta.url).href,
    };
}
