// @DOC The master's own shutdown: the first request decides the exit code and sends every thread its exit, the master leaves when the last thread is gone and SIGKILLs what is left at the kill floor; only a signal during a shutdown forces it.
/* @DOC
## Master shutdown

`createMasterShutdown({ ThreadMap, killMs })` is the master's side of a stop (`starter.mjs`); the thread's side is the
phased coordinator in `core/shutdown.mjs`, and the launcher's is `core/shutdown-runtime.sh`. The three budgets come
from `core/shutdown-timing.sh`: a thread drains within its budget, which stays under `killMs`, which stays under the
launcher's wait.

- `request(code)` starts the shutdown once. A second request joins the one in progress and its code is ignored.
- `signal()` is the signal handler: the first signal requests a clean shutdown (code 0), a signal during a shutdown
  forces it.
- `force()` SIGKILLs every thread still alive and exits with the code the shutdown was started with.
- `onBegin(fn)` registers work for the moment a shutdown begins, before the threads are told (`fn(code)`).
- `active()` tells whether a shutdown is in progress. Nothing may be forked once it is (`core/thread-supervisor.mjs`).
*/

import * as print from "../logging/include/print.mjs";

// ThreadMap: thread → child handle, pruned by the ipcBroker on each exit (core/child-process-ipc.mjs).
// exit, log and timers are seams for the selftest.
export function createMasterShutdown({ ThreadMap, killMs, exit = (code) => process.exit(code), log = print.lines, timers = globalThis }) {
    let active = false;
    // The code of the shutdown in progress: the first request decides it, a forced exit keeps it. A no-restart
    // code (core/exit-codes.sh) must reach the launcher unchanged, or the unit would start the application again.
    let code = 0;
    const listeners = [];
    // The handle was never killed and its process has not reported an exit code.
    const alive = (child) => !child.killed && child.exitCode === null;

    // The launcher sends its TERM once and a KILL only after its wait, so this is reached only by an operator's
    // repeated signal.
    function force() {
        for (const [thread, child] of ThreadMap) {
            if (alive(child)) {
                log.error("#", `${thread} killed by forced shutdown`);
                child.kill("SIGKILL");
            }
        }
        exit(code);
    }

    // Idempotent: every internal caller (essential crash, failed task, application:stop, master fault) may arrive
    // while the threads are draining, and none of them may cut that drain short with a SIGKILL. Forcing belongs to
    // the signal handler alone.
    function request(requested = 0) {
        if (active) return;
        active = true;
        // A crash-driven shutdown (essential-thread crash, master fault) must exit NON-ZERO so a
        // service manager or CI sees the failure. A signal-driven stop passes 0.
        code = requested;
        log.log("# Shutting down...");
        for (const fn of listeners) {
            try {
                fn(code);
            } catch (e) {
                log.error("#", "shutdown listener failed: " + (e?.message || e));
            }
        }

        for (const [, child] of ThreadMap) {
            try {
                // @contract ipc:exit emitter
                child.send({ command: "exit" });
            } catch {
                // IPC channel already closed — the child may have exited
            }
        }

        // Exit as soon as every thread is gone instead of always paying the kill floor; the floor
        // stays only as the SIGKILL fallback for a thread that is stuck.
        const poll = timers.setInterval(() => {
            if (ThreadMap.size === 0) {
                timers.clearInterval(poll);
                exit(code);
            }
        }, 50);
        timers.setTimeout(() => {
            timers.clearInterval(poll);
            for (const [thread, child] of ThreadMap) {
                if (alive(child)) {
                    log.error("#", `${thread} did not exit gracefully, sending SIGKILL`);
                    child.kill("SIGKILL");
                }
            }
            exit(code);
        }, killMs);
    }

    return {
        active: () => active,
        code: () => code,
        onBegin: (fn) => listeners.push(fn),
        request,
        force,
        signal: () => (active ? force() : request(0)),
    };
}
