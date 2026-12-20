// @DOC Inter-process communication for thread processes
/* @DOC
## Child Process IPC
Simple inter-process communication brokered by the main process for thread child processes.

### Thread Process (ipcThread)
Sets up message handlers in child process:
- `ß.on(command, fn)` - Register handler for command
- `ß.emit(command, arg)` - Send to all threads
- `ß.broadcast(command, arg)` - Send to others
- `ß.to(thread).emit(command, arg)` - Send to specific thread

### Who reports a crash
The master, which sees every exit, writes the one error-level (red) line of a crash. Every surviving thread hears
`thread:crashed` and logs it at notice; an essential crash stays red on every receiver. One survivor's notice is marked,
and devpanel-reporter turns that one into the fault record, since the master has no reporter of its own. A task that
exits with `TASK_FAILED` (`core/exit-codes.sh`) already reported its verdict: it is no crash and no crash is reported.
An exit the master asked for is no crash either, whatever its code: during the master's own shutdown, and for the thread
of an intentional restart (`core/thread-supervisor.mjs`), a non-zero exit is logged uncoloured as `stopped during boot`
(the thread never signalled ready) or `exited with code N during shutdown` / `during restart`, and no `thread:crashed` is
sent. A thread that had to be SIGKILLed for its restart is reported by the supervisor, in red, as what it is. The
thread side matches it: a boot that fails after its own shutdown began (`initFailureOutcome`) logs a notice and leaves
the exit to the coordinator, with the requested code, instead of `đ` and exit 1. Two callers apply it: the init IPC
handler below and BootManager.bootSequence() for a failing required step (`core/boot-manager.mjs`).

### Every exit: `thread:process-exited`
Apart from the crash report, the master sends every surviving thread `thread:process-exited` `{ thread, pid, code,
signal, exitedAt }` on EVERY exit (clean, task, restart, crash). Its one subscriber is the RPC loader, which rejects
the calls still pending on that incarnation (`@boilerplate-loaders/rpc/module.md`, Target exit). It writes no line.
*/
import { TASK_FAILED } from "./exit-codes.mjs";
import * as print from "../logging/include/print.mjs";
import * as bootPhases from "./boot-phases.mjs";

const RED = "\x1b[31m";
const CLEAR = "\x1b[0m";
// Why not a thread writing the red line with the master as a fallback: the log write and any acknowledgement are two
// steps, and a SIGKILL between them looks the same to the master whether the line was written or not, so such a line
// could be lost or doubled. Non-enumerable because makeLogger prints the enumerable keys of its context as a line prefix.
const CRASH_RECORD = Object.defineProperty({}, "threadCrashReport", { value: true });

// The survivor whose notice becomes the fault record, or undefined when nobody can be reached. Chosen at exit time, so
// a thread that already died is never chosen. Delivery has no acknowledgement (rpc/module.md): the record is at most
// once, unlike the master's line. Not a named thread: a deployment may not have that thread, and the reporter's store
// is shared by all processes, so any thread's capture reaches the delivering one.
function crashRecorder(ThreadMap, canReportCrash) {
    const connected = [...ThreadMap.keys()].filter((thread) => ThreadMap.get(thread).connected !== false);
    return connected.find((thread) => canReportCrash(thread)) ?? connected[0];
}

// A thread init (boot) that failed: exit 1 so the master's crash/respawn/cascade machinery engages — unless the
// thread's own shutdown had already begun, when the failure is the shutdown's consequence (a closed client, a closed
// channel): then a notice, and the coordinator's exit with the requested code.
export function initFailureOutcome(err, shutdown) {
    if (!shutdown || typeof shutdown.state !== "function" || shutdown.state() === "running") return { exit: 1 };
    const reason = shutdown.requested?.()?.reason ?? shutdown.state();
    return { exit: null, notice: "stopped during boot (shutdown: " + reason + "): " + (err?.message || String(err)) };
}

// askedToExit: why the master asked this thread to exit — "shutdown" (its own), "restart" (an intentional restart of
// this thread) — or null (core/thread-supervisor.mjs). An asked thread exits with 0 on purpose, an essential one
// included, so that exit is not reported as unexpected; a non-zero exit then is reported as stopped during boot /
// during shutdown / during restart, not as a crash.
// canReportCrash: whether a thread's reporter capture can be relied on (core/thread-supervisor.mjs: it is ready and will not exit soon).
// hasBooted: whether the thread signalled ready (core/thread-supervisor.mjs), for the "stopped during boot" wording.
export function ipcBroker(source, ThreadMap, onChildExit, lifecycle = "service", askedToExit = () => null, canReportCrash = () => true, hasBooted = () => true) {
    const ChildProcess = ThreadMap.get(source);

    const responder = {};

    responder.tothread = ({ thread, command, argument, delivery }) => {
        const target = ThreadMap.get(thread);
        if (target) target.send({ source, command, argument });
        // Targeted messages to a not-yet-forked (or exited) thread cannot be
        // delivered — surface the drop instead of discarding silently.
        // `delivery: "if-running"` declares best-effort semantics: the sender
        // knows the target may legitimately not be running (e.g. live-rebuild
        // invalidation to threads that preload from disk anyway) and the drop
        // is not an anomaly. Only such declared sends are silent — an
        // unexpected drop stays visible.
        else if (delivery !== "if-running") print.out("#", `IPC dropped: ${source} → ${thread} "${command}" — target thread not running`);
        return;
    };
    responder.broadcast = ({ command, argument }) => {
        for (const [id, Thread] of ThreadMap.entries()) if (id !== source) Thread.send({ source, command, argument });
        return;
    };
    responder.emit = ({ command, argument }) => {
        for (const Thread of ThreadMap.values()) Thread.send({ source, command, argument });
        return;
    };

    ChildProcess.on("message", ({ emitter, thread, command, argument, delivery }) => {
        // Issue #059: contain responder faults. A throw here (an argument the
        // advanced serialization cannot clone, say) would reach the master's
        // uncaughtException handler, which shuts the whole application down
        // (starter.mjs): one thread's bad message must not cost every thread.
        try {
            const handler = responder[emitter];
            if (handler) handler({ thread, command, argument, delivery });
        } catch (err) {
            print.error("#", "ipcBroker responder failed", emitter, command, err);
        }
    });

    // Handle child process exit — notify remaining threads but do not cascade
    ChildProcess.on("exit", (code, signal) => {
        ThreadMap.delete(source);
        // Every exit, whatever its code: the RPC loader rejects the calls that were pending on this incarnation
        // (rpc/module.md, Target exit). A command of its own, because ß.on holds one handler per command and
        // thread:crashed / thread:exited belong to ipcThread below. The pid names the incarnation; exitedAt (this
        // host's clock, as callTiming uses) precedes any re-fork, which the supervisor does only after this handler.
        const exit = { thread: source, pid: ChildProcess.pid ?? null, code, signal, exitedAt: Date.now() };
        for (const Thread of ThreadMap.values()) {
            if (Thread.connected === false) continue;
            // The callback takes a write error of a channel that is closing: that thread is leaving too, and the
            // master's "error" listener (core/thread-supervisor.mjs) would log it as a fault.
            try {
                // @contract ipc:thread:process-exited emitter
                Thread.send({ source, command: "thread:process-exited", argument: exit }, () => {});
            } catch {
                /* that thread is leaving as well */
            }
        }
        if (code === 0) {
            if (lifecycle === "essential" && !askedToExit()) {
                print.error("#", `${source} [essential] exited with code 0 — unexpected for essential thread`);
                // @contract ipc:thread:exited emitter
                for (const Thread of ThreadMap.values()) Thread.send({ source, command: "thread:exited", argument: { thread: source, lifecycle } });
            } else if (lifecycle === "task") {
                print.out("#", `${source} [task] completed`);
            } else {
                print.out("#", `${source} exited cleanly`);
            }
            if (onChildExit) onChildExit(source, code, signal);
            return;
        }
        // Only a task can hand in a verdict: from a service or an essential thread the same number is still a death.
        // Uncoloured and without the word "crashed": verify.sh fails a red run on the task's own red line and its report.
        if (lifecycle === "task" && code === TASK_FAILED) {
            print.error("#", `${source} [task] finished with failure (code ${code})`);
            if (onChildExit) onChildExit(source, code, signal);
            return;
        }
        // The master asked this thread to exit: a non-zero exit now is the consequence of that. Uncoloured and
        // without the word "crashed" (verify.sh's CRASH_PATTERN); the thread's own log carries any real fault.
        const asked = askedToExit();
        if (asked) {
            if (hasBooted(source)) print.out("#", `${source} [${lifecycle}] exited with code ${code} (signal ${signal}) during ${asked}`);
            else print.out("#", `${source} [${lifecycle}] stopped during boot (code ${code}, signal ${signal})`);
            if (onChildExit) onChildExit(source, code, signal);
            return;
        }
        announceCrash(source, ThreadMap, { code, signal, lifecycle }, canReportCrash);
        // Call restart handler if provided
        if (onChildExit) onChildExit(source, code, signal);
    });
}

// The crash report of "Who reports a crash" above: the master's one red line, then `thread:crashed` to every
// surviving thread (informational, it does not trigger an exit), one of them marked as the recorder. Exported for
// core/thread-supervisor.mjs: a fork that produced no process has no exit event for the broker to see, and is a crash all the same.
// `cause` replaces the "code N, signal S" wording for such an end.
export function announceCrash(source, ThreadMap, { code = null, signal = null, lifecycle = "service", cause } = {}, canReportCrash = () => true) {
    print.error(`${RED}# ${source} [${lifecycle}] crashed (${cause ?? `code ${code}, signal ${signal}`}) — remaining threads continue${CLEAR}`);
    const recorder = crashRecorder(ThreadMap, canReportCrash);
    const crash = { thread: source, code, signal, lifecycle };
    for (const [thread, Thread] of ThreadMap) {
        // A survivor whose channel is closing must not stop the others from hearing it.
        try {
            // @contract ipc:thread:crashed emitter
            Thread.send({ source, command: "thread:crashed", argument: { ...crash, record: thread === recorder } });
        } catch {
            /* that thread is leaving as well */
        }
    }
}

export function ipcThread() {
    const PROJECT = process.argv[2];
    const STARTER = process.argv[3];
    const THREAD = process.argv[4];

    process.title = STARTER + "-" + THREAD + "@" + PROJECT;

    const handlers = new Map();

    // ONE handler per command per thread: a registration replaces the earlier one. That is why a second
    // subscriber gets a command of its own (thread:ports beside thread:ready, thread:process-exited beside
    // thread:crashed) and why callers guard their registration with a flag. A replacement by a DIFFERENT
    // function is therefore almost always a second module taking the command away from the first, which
    // would go deaf without a trace: it is reported red, and stays last-wins so no boot depends on it.
    ß.on = function (command = "", fn = () => {}) {
        const earlier = handlers.get(command);
        // Before the loggers exist (ß.error is core-loaded during init) the line is coloured here: verify.sh finds a fault by its red.
        const report = ß.error || ((line) => print.error(RED + line + CLEAR));
        if (earlier !== undefined && earlier !== fn) report('ß.on("' + command + '"): a handler was already registered on this thread and is replaced — one command has one handler');
        handlers.set(command, fn);
    };

    // Every send returns a Promise backed by process.send's completion
    // callback — resolved once the message has been handed to the master's
    // channel (or the channel reported an error). Callers may ignore it;
    // task-thread exit awaits it so exiting cannot race the master's
    // dependency handling (a bare exit right after send can drop the
    // in-flight thread:ready).
    // handedOff(at, err), when given, runs after resolve: the awaiting code never waits on it.
    function flushedSend(message, handedOff) {
        ß.selftest?.observer?.active?.message();
        return new Promise((resolve) => {
            try {
                if (handedOff === undefined) {
                    process.send(message, (err) => resolve(err || null));
                    return;
                }
                // Only a thread:ready send reads the clock.
                process.send(message, (err) => {
                    const at = performance.now();
                    resolve(err || null);
                    handedOff(at, err);
                });
            } catch (err) {
                resolve(err);
                if (handedOff) handedOff(performance.now(), err);
            }
        });
    }

    // Every thread:ready send leaves a ready-send record (core/boot-phases.mjs), the worker's early one inside its boot step too.
    ß.emit = function (command, argument) {
        const handedOff = command === "thread:ready" ? bootPhases.readySend() : undefined;
        return flushedSend({ emitter: "emit", command, argument }, handedOff);
    };

    ß.broadcast = function (command, argument) {
        return flushedSend({ emitter: "broadcast", command, argument });
    };

    ß.to = function (thread) {
        return {
            // options.delivery: "if-running" — best-effort send; the broker
            // stays silent when the target thread is not running.
            emit: function (command, argument, options = {}) {
                return flushedSend({ emitter: "tothread", thread, command, argument, delivery: options.delivery });
            },
        };
    };

    // The master's graceful exit request: the phased drain (core/shutdown.mjs),
    // exiting 0 within the thread budget — under the master's SIGKILL floor.
    ß.on("exit", () => {
        if (ß.shutdown) return ß.shutdown.request(0, "master exit");
        process.exit(0);
    });

    ß.on("thread:crashed", ({ thread, code, signal, lifecycle, record }) => {
        if (lifecycle === "essential") return (ß.error || print.error)("CRITICAL: Thread " + thread + " [" + lifecycle + "] has crashed — this thread continues");
        // Yellow: the red line is the master's, written to fd 2, which is never diverted, so verify.sh sees it wherever
        // this thread is. This line keeps " crashed " for CRASH_PATTERN as well, including the sink scan: it would land
        // in tests.log only if it ran inside a test's context, and an IPC message does not.
        const line = "Thread " + thread + " [" + lifecycle + "] has crashed (code " + code + ", signal " + signal + ") — this thread continues";
        (ß.notice || print.out).call(record ? CRASH_RECORD : undefined, line);
    });

    ß.on("thread:exited", ({ thread, lifecycle }) => {
        (ß.notice || print.out)("Thread " + thread + " [" + lifecycle + "] exited unexpectedly");
    });

    ß.on("thread:essential-shutdown", ({ thread }) => {
        (ß.error || print.error)("Essential thread " + thread + " cannot recover — system is shutting down");
    });

    process.on("message", async ({ command, argument }) => {
        const fn = handlers.get(command);
        if (!fn) return;
        try {
            await fn(argument);
        } catch (err) {
            // Issue #059: contain IPC handler faults and attribute them to the
            // command. The boot handler is special — a boot failure MUST be fatal
            // (exit non-zero) so the master's crash/respawn/cascade machinery
            // engages, rather than leaving the thread half-booted forever (đ
            // logs-and-continues, so an unhandled boot rejection would silently
            // leave ß.READY false and thread:ready never emitted). Except once this
            // thread's shutdown has begun: then the coordinator owns the exit.
            if (command === "@boilerplate:thread:init") {
                const outcome = initFailureOutcome(err, ß.shutdown);
                if (outcome.exit === null) return (ß.notice || print.out)(outcome.notice);
                print.patiently(() => đ(err, "IPC handler failed", command));
                process.exit(outcome.exit);
            }
            đ(err, "IPC handler failed", command);
        }
    });

    // Issue #005: a child must not outlive the master (the master IS the crash
    // policy). If the IPC channel is lost — master died without a group signal
    // (uncaught throw, OOM-kill of the master PID, manual kill) — exit so the
    // ports free and the next boot is clean instead of orphan/EADDRINUSE.
    process.on("disconnect", () => {
        const say = () => (ß.error || print.error)("Master IPC channel lost — exiting");
        if (ß.shutdown) {
            say();
            return ß.shutdown.request(1, "master IPC channel lost");
        }
        print.patiently(say);
        process.exit(1);
    });
}

// Send a message back to the parent
//process.send({ thread, command, argument });
