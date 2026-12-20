// @DOC The master's thread supervisor: starts threads in dependency waves and decides what the end of a thread's process means — essential: stop the application; service: respawn with backoff, give up after repeated fast crashes; task: stop the application when it ends before it was ready.
/* @DOC
## Thread supervisor

`createThreadSupervisor()` holds the master's knowledge of its threads; `starter.mjs` supplies how a thread is forked
(`fork`) and what a forked thread is told (`onStarted`). Nothing here touches the process, the file system or the
ports, so the whole policy runs in a selftest with stand-in handles and timers.

A thread is in up to four sets:

| Set | Meaning |
|---|---|
| started | a fork was attempted at least once; it never leaves, so a wave cannot fork a second copy |
| ready | its current process signalled `thread:ready`; removed when that process ends |
| failed | the master stopped waiting for it (gave up, or a dependency failed); cleared by a new attempt |
| restarting | an intentional restart is in flight; its exit is not a crash |

What ends a thread: the `exit` event, seen by the ipcBroker (`core/child-process-ipc.mjs`), or an attempt that
produced no process at all (`notForked`). Both reach `onThreadEnd`, the one place the lifecycle policy lives.

### Readiness snapshots

Every change of who runs or who is ready is published through `onReadiness(snapshot)` (`starter.mjs` sends it to every
child as `thread:readiness`; `core/init-threads.mjs` turns it into `ß.thread.status()`). A snapshot is
`{ at, ready: [thread], running: { thread: forkedAt } }`: `running` holds the threads that have a process now, with the
`clock()` reading taken when that process was forked, and `at` is the `clock()` reading of the snapshot itself. The clock
is `process.hrtime.bigint()`, CLOCK_MONOTONIC on Linux, so a child can compare its own readings with both: that is what
lets a sender prove a notification older than a target's process (`@database-modules/database/include/notifyFanout.mjs`).

### Bound threads

A manual thread may declare `boundTo: "<manual thread>"` (validated in `core/thread-discovery.mjs`): it is one session
with that owner. `launch()` refuses it while the owner has no process or is being stopped, and whenever the owner's
process ends — stopped, crashed or restarted — the master stops every running thread bound to it. The bound thread's
own end does not touch the owner; the owner sees it in the readiness snapshot. @vue-modules/vite-hmr binds its HMR
backend this way, so no backend outlives its gateway.
*/
import { announceCrash, ipcBroker } from "./child-process-ipc.mjs";
import * as print from "../logging/include/print.mjs";

// verify.sh finds a fault in the master's output by its red.
const RED = "\x1b[31m";
const CLEAR = "\x1b[0m";

// Service respawn: the delay doubles from initialMs to maxMs (1s, 2s, 4s, 8s, 16s, 30s …). An uptime of stableMs
// resets it. More than giveUpAfter crashes in a row without that uptime end the attempts: the operator restarts it.
export const RESPAWN = Object.freeze({ initialMs: 1000, maxMs: 30000, stableMs: 5 * 60 * 1000, giveUpAfter: 5 });

// definitions: thread → definition (lifecycle). depsMap: thread → [dependency]. ThreadMap: thread → handle, shared
// with the broker and the shutdown. shutdown: core/master-shutdown.mjs. giveUp: core/give-up-record.mjs.
// fork(thread) returns the child handle; it may throw, or return a handle without a pid, when no process was
// produced. onStarted(thread, child) runs after the handle is registered and must not throw.
// onReadiness(snapshot) receives every changed readiness snapshot and must not throw.
// broker, announce, timers, now, clock and log are seams for the selftest (tester@dev/selftest@worker/thread-supervisor.mjs).
export function createThreadSupervisor({
    definitions,
    depsMap,
    ThreadMap,
    shutdown,
    giveUp,
    fork,
    onStarted = () => {},
    killMs,
    respawn = RESPAWN,
    broker = ipcBroker,
    announce = announceCrash,
    timers = globalThis,
    now = Date.now,
    clock = () => process.hrtime.bigint(),
    onReadiness = () => {},
    log = print.lines,
}) {
    const ready = new Set();
    const started = new Set();
    const failed = new Set();
    const restarting = new Set();
    const stopping = new Set();
    const respawns = new Map(); // thread → { restartCount, nextBackoff, lastStartTime, timer }
    const forkedAt = new Map(); // thread → clock() at the fork of its current process
    const lastOptions = new Map(); // thread → launch options preserved across intentional restart
    let bootTimer = null;
    let published = null;

    const lifecycleOf = (thread) => definitions[thread]?.lifecycle || "service";
    // Whether a thread's reporter capture of a crash can be relied on (crashRecorder): ready, and no task/manual about to exit.
    const canReportCrash = (thread) => ready.has(thread) && lifecycleOf(thread) !== "task" && lifecycleOf(thread) !== "manual";
    const unmet = (thread) => (depsMap.get(thread) || []).filter((d) => !ready.has(d));
    // Why the master asked a thread to exit, for the broker: such an exit is no crash, whatever its code.
    const askedToExit = (thread) => (shutdown.active() ? "shutdown" : restarting.has(thread) ? "restart" : stopping.has(thread) ? "stop" : null);

    // The current snapshot ("Readiness snapshots" above). A thread counts as ready only while its process exists: the
    // broker prunes ThreadMap before the lifecycle policy removes the thread from `ready`.
    function readiness() {
        const running = {};
        for (const thread of ThreadMap.keys()) running[thread] = forkedAt.get(thread) ?? 0n;
        return { at: clock(), ready: [...ready].filter((thread) => ThreadMap.has(thread)), running };
    }
    // Published only when the content changed: `at` alone is no change.
    function publish() {
        const snapshot = readiness();
        const content = JSON.stringify([snapshot.ready, Object.entries(snapshot.running).map(([thread, at]) => thread + "@" + at)]);
        if (content === published) return;
        published = content;
        onReadiness(snapshot);
    }

    function respawnOf(thread) {
        if (!respawns.has(thread)) respawns.set(thread, { restartCount: 0, nextBackoff: respawn.initialMs, lastStartTime: 0, timer: null });
        return respawns.get(thread);
    }
    function cancelRespawn(thread) {
        const state = respawns.get(thread);
        if (state?.timer) timers.clearTimeout(state.timer);
        if (state) state.timer = null;
    }
    function clearBootTimer() {
        if (bootTimer === null) return;
        timers.clearTimeout(bootTimer);
        timers.clearInterval(bootTimer);
        bootTimer = null;
    }
    // No fork during teardown: the pending respawns go with the shutdown.
    shutdown.onBegin(() => {
        for (const thread of respawns.keys()) cancelRespawn(thread);
        clearBootTimer();
    });

    // Marks every not-yet-started thread with a failed dependency as failed too, to a fixed point, so a chain
    // A → B → C reaches C when B fails.
    function cascadeFailures() {
        for (let changed = true; changed; ) {
            changed = false;
            for (const [thread, deps] of depsMap) {
                if (started.has(thread) || failed.has(thread)) continue;
                const cause = deps.find((d) => failed.has(d));
                if (cause === undefined) continue;
                failed.add(thread);
                giveUp.record(thread, `not started: dependency ${cause} failed`);
                changed = true;
            }
        }
    }

    function scheduleRespawn(thread, code, signal) {
        // Readiness ends with the process, not with the respawn: during the backoff gap, and for good after a
        // give-up, the thread serves nothing. A dependent must not be started on it and a sibling forked meanwhile
        // must not be told it is ready. The new instance signals thread:ready again.
        const wasReady = ready.delete(thread);
        const state = respawnOf(thread);
        // startThread recorded the start of this attempt, also for one that produced no process.
        const uptime = now() - state.lastStartTime;
        const stable = uptime >= respawn.stableMs;
        if (stable) {
            state.restartCount = 1;
            state.nextBackoff = respawn.initialMs;
        } else {
            state.restartCount += 1;
        }

        // The state stays: the uptime check resets it when the operator restarts the thread and it holds.
        if (!stable && state.restartCount > respawn.giveUpAfter) {
            const reason = `crashed ${state.restartCount} times without ${respawn.stableMs / 1000}s of stable uptime`;
            log.error("#", `${thread} [service] ${reason} — giving up; treating as failed`);
            giveUp.record(thread, reason);
            failed.add(thread);
            cascadeFailures();
            return;
        }

        const delay = state.nextBackoff;
        state.nextBackoff = Math.min(state.nextBackoff * 2, respawn.maxMs);
        log.error(
            "#",
            `${thread} [service] crashed (code ${code}, signal ${signal}, uptime ${(uptime / 1000).toFixed(1)}s, ${wasReady ? "ready" : "pre-ready"}) — respawn attempt ${state.restartCount} in ${delay}ms`,
        );
        // `started` keeps the thread, so a wave cannot fork a second copy while this timer is pending.
        state.timer = timers.setTimeout(() => {
            state.timer = null;
            startThread(thread);
        }, delay);
    }

    // What the end of a thread's process means for the application.
    function onThreadEnd(thread, code, signal) {
        if (shutdown.active()) return;
        publish();
        // Whatever ended the owner's process (stop, crash, restart), its bound threads go with it ("Bound threads").
        stopBound(thread);
        // An intentional restart or stop: its own exit listener cleans up; this exit is not a crash.
        if (restarting.has(thread) || stopping.has(thread)) return;
        const lifecycle = lifecycleOf(thread);

        if (lifecycle === "essential") {
            log.error("#", `Essential thread ${thread} crashed — initiating shutdown`);
            giveUp.record(thread, `essential thread crashed (code ${code}, signal ${signal}) — shutting the application down`);
            for (const [, child] of ThreadMap) {
                try {
                    // @contract ipc:thread:essential-shutdown emitter
                    child.send({ source: thread, command: "thread:essential-shutdown", argument: { thread } });
                } catch {
                    /* that thread is leaving as well */
                }
            }
            return shutdown.request(1);
        }
        if (lifecycle === "service") return scheduleRespawn(thread, code, signal);
        // A manual thread is started on demand and never auto-respawns or stops the application on exit.
        if (lifecycle === "manual") {
            ready.delete(thread);
            publish();
            return;
        }

        // A task completes to its exit. One that ends before it signalled ready (the
        // builder failing on a frontend-dependency validation) would leave its dependents waiting for good and a
        // partially booted application looking healthy: the application stops.
        if (ready.has(thread) || failed.has(thread)) return;
        failed.add(thread);
        cascadeFailures();
        const orphans = [...depsMap].filter(([t, deps]) => !started.has(t) && deps.includes(thread)).map(([t]) => t);
        if (orphans.length) log.error("#", `${thread} exited (code ${code}, signal ${signal}) before signalling ready — abandoning dependents: ${orphans.join(", ")}`);
        shutdown.request(1);
    }

    // An attempt that produced no process is a crash like any other: the master's red line and thread:crashed for
    // the survivors (announceCrash), then the lifecycle policy — so a service is retried with backoff instead of one
    // failed fork taking the application down or leaving the thread silently absent.
    function notForked(thread, err) {
        announce(thread, ThreadMap, { lifecycle: lifecycleOf(thread), cause: "not forked: " + (err?.code || err?.message || err) }, canReportCrash);
        onThreadEnd(thread, null, null);
    }

    // The single fork site, so the one place that keeps this invariant: nothing is forked once shutdown began. A
    // thread:ready already in flight reaches tryStartPending() after every child was sent its exit; a dependent
    // forked then would never receive one and would be SIGKILLed mid-boot at the kill floor.
    function startThread(thread, options = {}) {
        if (shutdown.active()) return;
        lastOptions.set(thread, options);
        // A new attempt is waited for again and judged afresh: a failure mark left from an earlier attempt would
        // make the task branch of onThreadEnd ignore this attempt's failure.
        giveUp.withdraw(thread);
        failed.delete(thread);
        respawnOf(thread).lastStartTime = now();

        // Pitfall: a fork fails in two ways. Node THROWS for the spawn errors it treats as fatal, and for the others
        // returns a handle without a pid that emits "error" and NEVER "exit" (Node 22: error ENOENT, error EPIPE for
        // the init send, close). A throw must not leave this function: from a timer or an IPC handler it would be a
        // master fault and stop everything. A pid-less handle left in ThreadMap would keep the thread neither ready
        // nor respawned and hold every shutdown to the kill floor.
        let child;
        try {
            child = fork(thread, options);
        } catch (err) {
            return notForked(thread, err);
        }
        const forked = child.pid !== undefined;
        ThreadMap.set(thread, child);
        forkedAt.set(thread, clock());
        broker(thread, ThreadMap, onThreadEnd, lifecycleOf(thread), () => askedToExit(thread), canReportCrash, (t) => ready.has(t));
        child.on("error", (err) => {
            log.error("#", `${thread} process error:`, err.message);
            // An error on a handle WITH a pid (a failed send or kill) says nothing about the process: its exit
            // decides. The identity check keeps the follow-up errors of a pid-less handle from ending it twice.
            if (forked || ThreadMap.get(thread) !== child) return;
            ThreadMap.delete(thread);
            notForked(thread, err);
        });
        onStarted(thread, child, options);
        publish();
    }

    function tryStartPending() {
        for (const [thread, deps] of depsMap) {
            if (lifecycleOf(thread) === "manual") continue;
            if (started.has(thread) || !deps.every((d) => ready.has(d))) continue;
            started.add(thread);
            startThread(thread);
        }
        const autoPending = [...depsMap.keys()].some((t) => lifecycleOf(t) !== "manual" && !started.has(t));
        if (!autoPending) clearBootTimer();
    }

    // On-demand start for a lifecycle:"manual" thread (master `thread:start` command).
    function launch(thread, options = {}) {
        if (shutdown.active()) return;
        if (!definitions[thread]) return log.error("#", `start requested for unknown thread "${thread}" — ignored`);
        if (lifecycleOf(thread) !== "manual") return log.error("#", `start requested for non-manual thread "${thread}" (${lifecycleOf(thread)}) — ignored`);
        if (ThreadMap.has(thread)) return log.log("#", `${thread} start requested — already running`);
        if (stopping.has(thread)) return log.log("#", `${thread} start requested — stop still in flight`);
        const owner = definitions[thread].boundTo;
        if (owner !== undefined && (!ThreadMap.has(owner) || stopping.has(owner))) return log.error("#", `${thread} start requested — its owner ${owner} is not running — ignored`);
        const missing = unmet(thread);
        if (missing.length > 0) return log.error("#", `${thread} start requested — waiting for: ${missing.join(", ")} — ignored`);
        ready.delete(thread);
        started.add(thread);
        startThread(thread, options);
    }

    // Intentional stop for a lifecycle:"manual" thread (master `thread:stop` command).
    // Mutually exclusive with restart(): cancels any in-flight restart so its exit listener will not fork.
    function stop(thread) {
        if (shutdown.active()) return;
        if (!definitions[thread]) return log.error("#", `stop requested for unknown thread "${thread}" — ignored`);
        if (lifecycleOf(thread) !== "manual") return log.error("#", `stop requested for non-manual thread "${thread}" (${lifecycleOf(thread)}) — ignored`);
        if (stopping.has(thread)) return;
        const wasRestarting = restarting.delete(thread);
        const child = ThreadMap.get(thread);
        if (!child) return;

        stopping.add(thread);
        log.log("#", `${thread} stop requested${wasRestarting ? " (cancelling in-flight restart)" : ""} — shutting down`);
        const killTimer = timers.setTimeout(() => {
            if (!child.killed && child.exitCode === null) {
                log.error(`${RED}# ${thread} did not exit within ${killMs}ms for stop — sending SIGKILL${CLEAR}`);
                child.kill("SIGKILL");
            }
        }, killMs);
        child.once("exit", () => {
            timers.clearTimeout(killTimer);
            stopping.delete(thread);
            ready.delete(thread);
            publish();
        });
        try {
            // @contract ipc:exit emitter
            child.send({ command: "exit" });
        } catch {
            // IPC channel already closed — the exit listener or the kill timer takes over
        }
    }

    // "Bound threads" above: called on every end of a process, so also for a thread that has no bound threads.
    function stopBound(owner) {
        for (const thread of Object.keys(definitions)) if (definitions[thread]?.boundTo === owner && ThreadMap.has(thread)) stop(thread);
    }

    // The master "thread:restart" command (ß.thread.restart, CLI `restart`): a clean respawn, no crash backoff.
    function restart(thread) {
        if (shutdown.active()) return;
        if (!definitions[thread]) return log.error("#", `restart requested for unknown thread "${thread}" — ignored`);
        if (restarting.has(thread) || stopping.has(thread)) return; // already in flight or stopping
        cancelRespawn(thread);

        const child = ThreadMap.get(thread);
        if (!child && lifecycleOf(thread) === "manual") {
            return log.error("#", `${thread} restart requested — manual thread is not running — ignored`);
        }
        // Never started: it waits for its dependencies (or one failed). Forking it here would boot it against
        // prerequisites that are not there; tryStartPending() starts it when they are ready.
        if (!child && !started.has(thread)) return log.error("#", `${thread} restart requested — not started yet, waiting for: ${unmet(thread).join(", ")} — ignored`);
        if (!child) {
            // A completed task, or a service between two crash respawns.
            log.log("#", `${thread} restart requested — not running, starting`);
            ready.delete(thread);
            return startThread(thread, lastOptions.get(thread) || {});
        }

        restarting.add(thread);
        log.log("#", `${thread} restart requested — stopping for clean respawn`);
        const killTimer = timers.setTimeout(() => {
            if (!child.killed && child.exitCode === null) {
                // The one report of a thread that could not leave: the broker names its exit "during restart", uncoloured.
                log.error(`${RED}# ${thread} did not exit within ${killMs}ms for restart — sending SIGKILL${CLEAR}`);
                child.kill("SIGKILL");
            }
        }, killMs);
        // The broker's exit listener was registered at fork time, so it runs first and sees `restarting` still
        // set: onThreadEnd skips the crash policy, and this listener forks again unless stop() superseded it.
        const savedOptions = lastOptions.get(thread) || {};
        child.once("exit", () => {
            timers.clearTimeout(killTimer);
            if (!restarting.delete(thread) || stopping.has(thread)) return;
            ready.delete(thread);
            publish();
            startThread(thread, savedOptions);
        });
        try {
            // @contract ipc:exit emitter
            child.send({ command: "exit" });
        } catch {
            // IPC channel already closed — the exit listener or the kill timer takes over
        }
    }

    // Boot progress: after delayMs, and then every intervalMs, names the threads still waiting for a dependency
    // that can still become ready. Threads behind a failed dependency were announced once, at the failure.
    function watchBoot({ delayMs, intervalMs }) {
        const report = () => {
            const hopeless = (t) => unmet(t).length > 0 && unmet(t).every((d) => failed.has(d));
            const stuck = [...depsMap.keys()].filter((t) => lifecycleOf(t) !== "manual" && !started.has(t) && !failed.has(t) && !hopeless(t));
            if (stuck.length === 0) return clearBootTimer();
            log.error("# Waiting for dependencies:", stuck.map((t) => `${t} (waiting for: ${unmet(t).join(", ")})`).join("; "));
        };
        bootTimer = timers.setTimeout(() => {
            report();
            if (bootTimer !== null) bootTimer = timers.setInterval(report, intervalMs);
        }, delayMs);
    }

    return {
        // Wave 0, and every later wave: forks each thread whose dependencies are all ready.
        start: tryStartPending,
        // On-demand start and stop for lifecycle:"manual" threads.
        launch,
        stop,
        // A thread signalled thread:ready (a repeat for a thread already ready changes nothing).
        markReady(thread) {
            if (ready.has(thread)) return;
            ready.add(thread);
            publish();
            tryStartPending();
        },
        restart,
        watchBoot,
        readyThreads: () => [...ready],
        // The current readiness snapshot, for a child that asks (starter.mjs answers its `thread:readiness` request).
        readiness,
        snapshot: () => ({ ready: [...ready], started: [...started], failed: [...failed], restarting: [...restarting], stopping: [...stopping] }),
    };
}
