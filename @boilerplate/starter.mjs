// @DOC Entry point - forks child processes for threads with dependency-based ordering
/* @DOC
## Boilerplate Starter
Entry point for an application in the framework.

The project root should have at least one mjs file which is the starting point for the whole application.
```import boilerplate from "./@boilerplate/starter.mjs";```

Once the import loaded all the necessary modules, it is started with the initial global ß options object as argument.
```boilerplate({ DEBUG: true});```

### Thread Discovery
Threads are auto-discovered by scanning `threads.mjs` files of boilerplate-modules.
Each thread runs in a forked child process with IPC communication.

### Listener Discovery
A listener that is not a server thread — `@sensor-modules/minew`'s device-facing
TCP gateway — declares the port it will bind in a module-root `listeners.mjs`,
scanned here in the same pass. The master resolves those declarations before it
allocates anything (`core/instance.mjs`), so such a port is owned and reserved
before the first fork, and hands the resolved map back to every thread.

### Dependency-Based Boot
Threads declare a `dependency` property (string or array) in their thread definition.
The starter resolves dependencies and forks threads in waves — a thread is started only
after all its dependencies have signaled `thread:ready` via IPC.

### Where the parts live
This file wires the master together and owns what touches the process: the fork itself, the init payload and the
commands a thread sends to the master. The rules are in `core/`:

| Part | File |
|---|---|
| module scan for threads.mjs / listeners.mjs / boilerplate.mjs, dependency graph | `core/thread-discovery.mjs` |
| public entry, reserved ports, allocation | `core/port-plan.mjs` (rules: `core/instance.mjs`) |
| waves, crash policy, respawn, restart | `core/thread-supervisor.mjs` |
| the master's shutdown and forced exit | `core/master-shutdown.mjs` |
| the record of threads the master gave up on | `core/give-up-record.mjs` |
| message routing between threads, crash report | `core/child-process-ipc.mjs` |

*/

import { fork } from "node:child_process";
import * as print from "./logging/include/print.mjs";
import path from "node:path";
import fs from "node:fs";
import { TIMING as SHUTDOWN_TIMING } from "./core/shutdown.mjs";
import { host as runtimeHost } from "./platform/index.mjs";
import { registerChild, unregisterChild } from "./core/process-registry.mjs";
import { applicationStopRequest } from "./core/exit-codes.mjs";
import UNIT_MODE, { MODE_KEYS } from "./core/unit-mode.mjs";
import INSTANCE_KIND, { INSTANCE_KEYS } from "./core/instance-kind.mjs";
import { datastorePaths, createDatastore } from "./core/datastore-paths.mjs";
import { runtimePaths, createRuntime, requireRun, startRun, startAttempt } from "./core/runtime-paths.mjs";
import { preflightInstanceSockets } from "./core/unix-sockets.mjs";
import { discoverThreads, resolveDependencies } from "./core/thread-discovery.mjs";
import { planPorts } from "./core/port-plan.mjs";
import { createGiveUpRecord } from "./core/give-up-record.mjs";
import { createMasterShutdown } from "./core/master-shutdown.mjs";
import { createThreadSupervisor } from "./core/thread-supervisor.mjs";

const RUNTIME = runtimePaths();
const DATASTORE = datastorePaths();
// thread → child handle of its running process. Shared by the supervisor, the shutdown and the ipcBroker, which
// prunes it on each exit.
const ThreadMap = new Map();
const PROJECT = process.cwd().split("/").pop();
const STARTER = process.argv[1].split("/").pop().split(".")[0];
const CWD = RUNTIME.cwd;
const DEPENDENCY_WAIT_LOG_DELAY_MS = 120000;
const DEPENDENCY_WAIT_LOG_INTERVAL_MS = 60000;

process.title = STARTER + "@" + PROJECT;

// A condition that makes a boot pointless, found before anything was forked.
function fatal(message) {
    print.lastWords("# FATAL: " + message);
    return process.exit(1);
}

export default async function main(initializationals = {}) {
    createRuntime(RUNTIME);
    createDatastore(DATASTORE);
    const RUN_LOG = process.env.BP_RUN_LOG ? requireRun(RUNTIME, process.env.BP_RUN_LOG) : startRun(RUNTIME);
    process.env.BP_RUN_LOG = RUN_LOG;
    // Run mode is a property of the INSTANCE, not of the host and not of the
    // entry file: one entry file is shared by every instance of an application,
    // so it cannot carry a per-instance decision. UNIT_MODE was captured in
    // core/unit-mode.mjs at ITS module-evaluation time — before this entry's
    // body ran, and from a shell variable `.env` cannot reach. Writing it back
    // here, before the discovery, makes it canonical for the master's @dev/@prod
    // folder gate, every threads.mjs evaluation, and every forked child.
    process.env.NODE_ENV = UNIT_MODE;
    if (UNIT_MODE === "development") runtimeHost.configureDevelopment?.(initializationals, process.env);

    // Entry mode keys are IGNORED, never fatal — an existing entry file must
    // not become a boot failure. Ignoring requires an active strip: prepOp
    // keeps an entry-set ß.PROD and then skips the constant file, so a key
    // merely left in place would be obeyed rather than ignored.
    const declaredModeKeys = MODE_KEYS.filter((key) => initializationals[key] !== undefined);
    for (const key of declaredModeKeys) delete initializationals[key];
    if (declaredModeKeys.length) print.out("#", `entry config declares ${declaredModeKeys.join(", ")} — ignored; run mode is the unit's NODE_ENV (${UNIT_MODE})`);

    // The instance kind on the same terms (core/instance-kind.mjs): canonical for every forked child, which
    // reads it through ß.EPHEMERAL_INSTANCE; an entry key that would pre-assign that constant is stripped.
    process.env.BP_INSTANCE_KIND = INSTANCE_KIND;
    for (const key of INSTANCE_KEYS) delete initializationals[key];

    const { THREADS, boilerplates, thread_definitions, listener_declarations, modules_composed } = await discoverThreads(initializationals, { cwd: CWD });
    const initial = { PROJECT, STARTER, ...boilerplates, ...initializationals, CWD, RUNTIME, DATASTORE, RUN_LOG };
    const lifecycleOf = (thread) => thread_definitions[thread]?.lifecycle || "service";
    // Keep the full registry for build discovery, but schedule only the task in the disposable release tree.
    const frontendOnly = process.argv[2] === "--frontend-only";
    if (frontendOnly && (INSTANCE_KIND !== "ephemeral" || UNIT_MODE !== "production" || lifecycleOf("builder") !== "task")) {
        return fatal("--frontend-only requires an ephemeral production builder task");
    }

    let depsMap, ports;
    try {
        depsMap = resolveDependencies(thread_definitions);
        if (frontendOnly) depsMap = new Map([["builder", []]]);
        ports = planPorts({ definitions: thread_definitions, listenerDeclarations: listener_declarations, config: initializationals });
    } catch (err) {
        return fatal(err.message);
    }
    // THE authoritative port map. The master allocates it before the first
    // fork and hands the whole map to every child in its init payload — at the
    // initial fork, at a crash respawn and at a single-thread restart alike.
    // A thread restarted by itself (ß.thread.restart("proxy")) therefore comes
    // back with complete routing, instead of waiting for ready events that
    // already fired. Ready events UPDATE this map; they are not its only source.
    const portMap = {};

    const giveUp = createGiveUpRecord({ file: path.join(RUN_LOG, `gave-up.${process.pid}.list`), lifecycleOf });
    const shutdown = createMasterShutdown({ ThreadMap, killMs: SHUTDOWN_TIMING.masterKillMs });
    // A deliberate stop (code 0) withdraws this boot's give-up record; a failed boot keeps it (core/give-up-record.mjs).
    shutdown.onBegin((code) => {
        if (code === 0) giveUp.clear();
    });

    // runtime/processes/threads.list carries the ACTUAL ports, not the declared hints: it is
    // written after allocation and rewritten whenever a thread reports a port
    // that differs from the one it was handed, so an operator reading it and
    // an `ss -ltnp` of the box always agree.
    function writeThreadsList() {
        try {
            const lines = [...depsMap].map(
                ([thread, deps]) =>
                    `${thread}\t${lifecycleOf(thread)}\t${deps.length ? deps.join(", ") : "-"}\t${portMap[thread] ?? thread_definitions[thread].roles?.servers?.port ?? ""}`,
            );
            fs.writeFileSync(path.join(RUNTIME.processes, "threads.list"), lines.join("\n") + "\n");
            fs.writeFileSync(path.join(RUN_LOG, "threads.list"), lines.join("\n") + "\n");
        } catch {}
    }

    // A distinct command, NOT thread:ready: ß.on() holds ONE handler per command per thread, so reusing
    // thread:ready would displace the proxy's own subscriber.
    function sendPorts(child) {
        try {
            // @contract ipc:thread:ports emitter
            child.send({ source: "master", command: "thread:ports", argument: { ports: { ...portMap } } });
        } catch {}
    }

    // Peer readiness (core/thread-supervisor.mjs "Readiness snapshots"): a command of its own for the same reason
    // as thread:ports. The send callback takes a write error of a channel that is closing: that child is leaving.
    function sendReadiness(child, snapshot) {
        if (child.connected === false) return;
        try {
            // @contract ipc:thread:readiness emitter
            child.send({ source: "master", command: "thread:readiness", argument: snapshot }, () => {});
        } catch {}
    }

    // child handle → the log directory of its attempt, for the init payload.
    const attempts = new WeakMap();

    // The fork itself (core/thread-supervisor.mjs calls it, and handles a throw or a handle without a pid).
    function forkThread(THREAD) {
        const BPLOG = startAttempt(RUN_LOG, STARTER, THREAD);
        const Child = fork(CWD + "/@boilerplate/thread.mjs", [PROJECT, STARTER, THREAD], {
            stdio: ["inherit", "inherit", "inherit", "ipc"],
            serialization: "advanced",
            env: { ...process.env, BPLOG },
            execArgv: [...process.execArgv.filter((arg) => !arg.startsWith("--diagnostic-dir=")), "--diagnostic-dir=" + BPLOG],
        });
        attempts.set(Child, BPLOG);
        if (Child.pid === undefined) return Child;

        // Diagnostics only: the attempt runs without it.
        try {
            fs.writeFileSync(path.join(BPLOG, "process.json"), JSON.stringify({ pid: Child.pid, starter: STARTER, thread: THREAD }) + "\n");
        } catch (e) {
            print.error("#", "process.json: could not write for " + THREAD + ": " + (e?.message || e));
        }
        // Ownership registration: recorded the moment the child exists,
        // with its kernel start time, so the launcher can terminate it even if this
        // master dies before the launcher looks, and never a reused pid.
        try {
            registerChild({ processesDirectory: RUNTIME.processes, master: process.pid, thread: THREAD, pid: Child.pid });
        } catch (e) {
            print.error("#", "process registry: could not register " + THREAD + ": " + (e?.message || e));
        }
        Child.once("exit", () => unregisterChild({ processesDirectory: RUNTIME.processes, pid: Child.pid }));
        return Child;
    }

    // What a forked thread is told, and the commands it may send to the master itself (emitter: "master"
    // envelopes are ignored by the ipcBroker responder map, so they route nowhere else).
    function onStarted(THREAD, Child, options = {}) {
        if (frontendOnly) Child.once("exit", (code) => shutdown.request(code === 0 && supervisor.readyThreads().includes("builder") ? 0 : 1));
        Child.on("message", ({ emitter, command, argument }) => {
            if (command === "thread:ready") {
                // A thread that lost the bind race re-acquired its own port —
                // record it and push the corrected map to every child. Guarded
                // on a numeric port: a portless thread:ready is legitimate
                // (@database-modules/document-seeder re-emits one for worker).
                if (typeof argument?.port === "number" && portMap[THREAD] !== argument.port) {
                    portMap[THREAD] = argument.port;
                    writeThreadsList();
                    for (const child of ThreadMap.values()) sendPorts(child);
                }
                // Replay the map to THIS child now that it certainly has a
                // handler: a broadcast that arrived between its fork and the
                // completion of its own initThreads() was dropped by the child
                // dispatcher (no handler yet) and nothing else would replay it.
                sendPorts(Child);
                supervisor.markReady(THREAD);
            }
            // A child asks once its handler exists (core/init-threads.mjs): a snapshot sent before that was dropped.
            if (emitter === "master" && command === "thread:readiness") sendReadiness(Child, supervisor.readiness());
            if (emitter === "master" && command === "thread:restart") supervisor.restart(argument?.thread || THREAD);
            if (emitter === "master" && command === "thread:start") supervisor.launch(argument?.thread, { args: argument?.args });
            if (emitter === "master" && command === "thread:stop") supervisor.stop(argument?.thread || THREAD);
            if (emitter === "master" && command === "application:stop") {
                const request = applicationStopRequest({ ...argument, thread: THREAD });
                // A request while shutting down would join the shutdown in progress, whose code stays: it is not announced.
                if (!request) print.error("#", `${THREAD} requested an application stop with a code that is not a no-restart code — ignored`);
                else if (!shutdown.active()) {
                    print.error("#", `application stop requested by ${request.thread}: ${request.reason} (exit ${request.code})`);
                    shutdown.request(request.code);
                }
            }
        });

        try {
            // PORTS: the authoritative map, handed over at EVERY fork — initial
            // wave, crash respawn and single-thread restart. RESERVED: the
            // exclusion set a thread needs if it has to re-acquire after losing
            // the bind race with a sibling instance. READY_THREADS: which
            // threads the master has already seen ready — state a thread
            // restarted ALONE cannot learn from events that fired before it
            // existed (the proxy holds every request for a backend it has not
            // seen ready). NOT `READY`: that name is the thread's OWN boot flag
            // (`thread.mjs`), and an init payload key lands on ß directly — a
            // truthy array there would tell every thread it had finished
            // booting before it started. LISTENERS: the resolved ports of the
            // listeners that are not threads, so each binds the value the master
            // reserved for it instead of re-deriving one.
            Child.send({
                command: "@boilerplate:thread:init",
                argument: {
                    ...initial,
                    BPLOG: attempts.get(Child),
                    THREAD,
                    THREADS,
                    PORTS: { ...portMap },
                    RESERVED: [...ports.reserved],
                    READY_THREADS: supervisor.readyThreads(),
                    LISTENERS: { ...ports.listeners },
                    PUBLIC_PORT: ports.publicPort,
                    PUBLIC_PORT_SUFFIX: ports.publicPort === 443 ? "" : ":" + ports.publicPort,
                    VITE_PORT: ports.vitePort,
                    INSTANCE: ports.instanceName,
                    INSTANCE_TAG: ports.instanceTag,
                    ...(options?.args !== undefined ? { THREAD_ARGS: options.args } : {}),
                },
            });
        } catch (e) {
            print.error("#", `Failed to send init to ${THREAD}:`, e.message);
        }
    }

    const supervisor = createThreadSupervisor({
        definitions: thread_definitions,
        depsMap,
        ThreadMap,
        shutdown,
        giveUp,
        fork: forkThread,
        onStarted,
        onReadiness: (snapshot) => {
            for (const child of ThreadMap.values()) sendReadiness(child, snapshot);
        },
        killMs: SHUTDOWN_TIMING.masterKillMs,
    });
    supervisor.watchBoot({ delayMs: DEPENDENCY_WAIT_LOG_DELAY_MS, intervalMs: DEPENDENCY_WAIT_LOG_INTERVAL_MS });

    // Every server thread's port is acquired BEFORE the first fork, so the map the children receive is already
    // the real one (core/port-plan.mjs).
    try {
        if (!frontendOnly) Object.assign(portMap, await ports.allocate());
    } catch (err) {
        if (!err.fatal) throw err;
        return fatal(err.message);
    }
    writeThreadsList();

    // Every Unix socket the threads will create, checked before the first fork: one clear line instead of a
    // zmq stack trace or a crash loop (core/unix-sockets.mjs). Relocated zeromq directories are created here.
    try {
        preflightInstanceSockets({
            processes: RUNTIME.processes,
            maildir: DATASTORE.maildir,
            threads: [...depsMap.keys()],
            maildirComposed: !frontendOnly && modules_composed.has("maildir"),
        });
    } catch (err) {
        return fatal(err.message);
    }

    // Installed BEFORE the first fork: from the first child on, a signal or a master fault has threads to take
    // down with it. A signal-driven stop is a clean shutdown; the same signal again, while that
    // shutdown is in progress, forces it (core/master-shutdown.mjs).
    process.on("SIGTERM", () => shutdown.signal());
    process.on("SIGUSR1", () => shutdown.signal());

    // Issue #005/#059: the master has no error boundary of its own, so any
    // uncaught throw would kill it and orphan every child (which keep their
    // ports until the next boot). Tear the children down with the master via the
    // graceful shutdown so ports free and the respawn is clean. A fault DURING a
    // shutdown changes nothing: the bounded shutdown is already running.
    process.on("uncaughtException", (err) => {
        print.error("#", "master uncaughtException — shutting down all threads:", err);
        shutdown.request(1); // An uncaught master fault is a failure → non-zero exit
    });
    process.on("unhandledRejection", (reason) => {
        print.error("#", "master unhandledRejection:", reason);
    });

    // Wave 0 — threads with no dependencies
    supervisor.start();
}
