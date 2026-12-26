// @DOC Manages ordered boot sequence for threads
/* @DOC
## Boot Manager
Manages the ordered boot sequence for each thread.

### Boot Registration
Modules register boot steps via `this.bootstep(n).register(fn, options)` where n is a number and fn is a function.
Lower numbers execute first. Steps are awaited sequentially. Steps are required by default.

### Usage in module.mjs
```javascript
export default async function() {
    // Register a boot step — do NOT await it here.
    // The returned promise resolves when the boot sequence reaches this step,
    // which happens after all modules are loaded. Awaiting here would deadlock.
    this.bootstep(100).register(async function myBootStep() {
        // code that runs during boot sequence
    });

    this.bootstep(200).register(myTransientStep, {
        retry: { count: 3, backoffMs: 1000 },
    });

    this.bootstep(300).register(myOptionalStep, {
        required: false,
    });
}
```

### Permissions Context
The entire boot sequence runs inside `ß.context.runAsSystem(...)` — the system permissions context.
All boot steps (including document seeding, collection initialization) inherit unrestricted permissions.

### Registering during the sequence
A step may register further steps while the sequence runs. Before each step the not-yet-run steps are sorted again, so a late step
runs at its own sequence among the others. Its sequence must not be lower than the registering step's: a lower one
cannot be honoured any more and stops the boot. A step of the same sequence runs after the steps already registered there.

### Shutdown during boot
A required step that fails while the thread is running stops the process: red `ERROR in BootManager.bootSequence()`, `đ`, exit 1.
Once the thread's own shutdown has begun (`ß.shutdown.state()` is not `running`), the same failure is the shutdown's consequence
(a closed client, a closed channel): it is logged as one notice `stopped during boot (shutdown: <reason>): <message>`, its
boot.log record carries `interrupted: true`, no further step runs, and the exit is left to the coordinator with the requested
code (`initFailureOutcome` in `core/child-process-ipc.mjs`, the rule the init IPC handler applies too). `bootSequence()`
then resolves `{ interrupted: true }`, and `thread.mjs` does not signal ready.

### Boot Logging
Boot steps are logged to `runtime/log/<run>/threads/<starter>.<thread>/<attempt>/boot.log` for debugging. `elapsedMs` is whole
milliseconds on the monotonic clock (`performance.now()`), from the start of the step to its record.
A step still running after 60 s is logged once as a notice; it is not a failure.

### Step parts
A step function receives its step object. `step.mark(part, { hooks, failed })` closes a named part of the step in memory; the parts go
to `boot-phases.log` beside boot.log (`core/boot-phases.mjs`) with the step's record, from `prelude` to `remainder`, and sum exactly to
its `elapsedMs`. A step that exits the process itself calls `step.flushMarks()` first. The manager also writes the `to-first-step` and
`boot-steps` phases there.
*/

import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { initFailureOutcome } from "./child-process-ipc.mjs";
import * as bootPhases from "./boot-phases.mjs";
import * as print from "../logging/include/print.mjs";

const $RED = "\x1b[31m";
const $YELLOW = "\x1b[33m";
const $CLEAR = "\x1b[0m";

function compare(a, b) {
    if (!a.sequence) return 0;
    if (!b.sequence) return 0;

    if (a.sequence < b.sequence) {
        return -1;
    }
    if (a.sequence > b.sequence) {
        return 1;
    }
    return 0;
}

export default function ({ THREAD }) {
    const sequence = [];
    let last_step = {};
    // The index of the next step to run, the sequence number of the step running now (0 before the boot sequence
    // starts), and whether a registration arrived since the tail was last sorted.
    let next = 0;
    let running = 0;
    let unsorted = true;

    const logdir = process.env.BPLOG;
    const logfile = path.join(logdir, "boot.log");

	const debug = ß.debug || print.out

    function sleep(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    function normalizeRetry(retry) {
        if (!retry) return { count: 0, backoffMs: 0, maxBackoffMs: 0 };
        if (typeof retry === "number") return { count: Math.max(0, Math.floor(retry)), backoffMs: 1000, maxBackoffMs: 30000 };
        const count = Math.max(0, Math.floor(Number(retry.count || retry.retries || 0)));
        const backoffMs = Math.max(0, Math.floor(Number(retry.backoffMs || retry.backoff || 1000)));
        const maxBackoffMs = Math.max(backoffMs, Math.floor(Number(retry.maxBackoffMs || retry.maxBackoff || 30000)));
        return { count, backoffMs, maxBackoffMs };
    }

    try {
        fs.mkdirSync(logdir);
    } catch (e) {
      	if (e.code !== "EEXIST") print.error("Cannot create " + logdir);
    }

    function register(o = {}) {

        return new Promise((resolve, reject) => {
            // Allowlisted step record. The registering module context (`this`)
            // must NOT be copied wholesale onto the step: it carries the module
            // loggers (so a truthy `step.error` on every step — the compact log
            // then claimed every successful step had errored) plus functions and
            // circular structures that bloated the diagnostics.
            const step = {
                module: o.module ?? this?.module,
                collection: o.collection ?? this?.collection,
                sequence: o.sequence,
                function: o.function,
                stepname: o.stepname,
                required: o.required !== false,
                retry: normalizeRetry(o.retry),
            };

            function error(...args) {
                print.lastWords($RED, step.module || '', "ERROR in BootManager.register()", ...args, $CLEAR);
                print.lastWords(o);
                process.exit(1);
            }

            if (!step.module) error("Failed to register boot step. Argument or context variable module is required.");

            if (!step.sequence) error("Failed to register boot step. sequence?");
            if (typeof step.sequence !== "number") error("Failed to register boot step. Number?");

            if (!step.function) error("Failed to register boot step. function?");
            if (typeof step.function !== "function") error("Failed to register boot step. non-function?");
            if (!step.stepname) step.stepname = THREAD + " Boot Step #" + step.sequence;

            step.resource = step.collection + "/" + step.module; // ... file?

            step.resolve = resolve;
            step.reject = reject;

            if (running && step.sequence < running) error("Failed to register boot step #" + step.sequence + ": the sequence is already at #" + running + ".");

            sequence.push(step);
            unsorted = true;
        });
    }

    async function bootSequence() {
        let interrupted = false;
        let started = false;
        // The last step's recorded end: boot-steps ends there, so its boot.log write and part flush fall in the readiness tail.
        let lastEnd = 0;
        await ß.context.runAsSystem(async () => {
            for (;;) {
                // A running step may have registered more: the tail is sorted again, the steps already run stay put.
                if (unsorted) {
                    sequence.push(...sequence.splice(next).sort(compare));
                    unsorted = false;
                }
                if (next >= sequence.length) break;
                const step = sequence[next++];
                running = step.sequence;
                last_step = step;
                let stepTimer;
                // Monotonic, and the same samples bound the step's parts (core/boot-phases.mjs), so they sum to elapsedMs exactly.
                const t0 = performance.now();
                // to-first-step ends at this very sample; its record is held and written with the first step's records (writeRecord,
                // after the step's end), so the write is in neither to-first-step, the step, nor boot-steps before the step.
                if (!started) bootPhases.phase("to-first-step", t0, { later: true });
                started = true;
                bootPhases.setRunningStep(step.sequence);
                const marks = bootPhases.stepMarks(step, t0);
                step.mark = marks.mark;
                step.flushMarks = marks.flush;

                // Compact per-step record (allowlisted — never the step object
                // itself: it carries the module context, whose `error` LOGGER
                // reads as a failure marker, at 240-330KB per step).
                // MUST be appended BEFORE resolve/reject/process.exit so the
                // fatal step's record — the one an operator needs most — is on
                // disk when the process dies.
                const writeRecord = () => {
                    const tEnd = performance.now();
                    lastEnd = tEnd;
                    const record = {
                        when: new Date().toISOString(),
                        sequence: step.sequence,
                        resource: step.resource,
                        stepname: step.stepname,
                        attempts: step.attempts,
                        elapsedMs: Math.round(tEnd) - Math.round(t0),
                        required: step.required,
                    };
                    if (step.optionalFailure) record.optionalFailure = true;
                    if (step.interrupted) record.interrupted = true;
                    if (step.bootFailure) record.error = String(step.bootFailure?.message || step.bootFailure).slice(0, 500);
                    try {
                        fs.appendFileSync(logfile, JSON.stringify(record) + "\n", "utf8");
                    } catch (err) {
                        print.error("Cannot append boot record", logfile, err?.message);
                    }
                    marks.remainder(tEnd);
                };

                try {
                    stepTimer = setTimeout(() => {
                        // A notice: the step is still running. A step that fails is reported in red below, a thread that never gets ready by the readiness check.
                        (ß.ntc || print.out)(`Boot step ${step.stepname} (${step.resource || ""}) is taking longer than 60s on ${THREAD}`);
                    }, 60000);
                    if (ß.bootlog) ß.bootlog(`#${step.sequence} ${step.resource || step.stepname}`);
                    const attempts = 1 + (step.retry?.count || 0);
                    for (let attempt = 1; attempt <= attempts; attempt++) {
                        try {
                            marks.attempt(attempt, performance.now());
                            step.result = await step.function(step);
                            step.attempts = attempt;
                            // A retried failure that later succeeded is not a boot
                            // failure — keep `attempts` as the retry evidence.
                            step.bootFailure = undefined;
                            break;
                        } catch (err) {
                            // Terminal failures report the attempts they used too.
                            step.attempts = attempt;
                            step.bootFailure = err;
                            if (attempt >= attempts) throw err;
                            const delay = Math.min(
                                step.retry.maxBackoffMs || step.retry.backoffMs || 0,
                                (step.retry.backoffMs || 0) * (2 ** (attempt - 1)),
                            );
                            print.error($YELLOW, `Boot step ${step.stepname} (${step.resource || ""}) failed on ${THREAD}; retry ${attempt}/${step.retry.count} in ${delay}ms`, $CLEAR);
                            (đ || print.out)(err);
                            if (delay > 0) await sleep(delay);
                        }
                    }
                    clearTimeout(stepTimer);
                    const elapsed = Math.round(performance.now()) - Math.round(t0);
                    if (ß.bootlog) ß.bootlog(`#${step.sequence} done ${elapsed}ms`);
                    if (elapsed > 500) debug(`[boot] ${THREAD} #${step.sequence} ${step.stepname} (${step.resource || ""}) ${elapsed}ms`);
                    writeRecord();
                    step.resolve(step.result);
                } catch (err) {
                    if (stepTimer) clearTimeout(stepTimer);
                    if (step.required === false) {
                        // Optional failure: diagnosable (đ box + yellow line), but
                        // not painted as a red crash — the boot continues by contract.
                        step.result = null;
                        step.optionalFailure = true;
                        (đ || print.out)(err, { stepname: step.stepname, resource: step.resource });
                        print.error($YELLOW, "Optional boot step failed; continuing", step.stepname, step.resource || "", $CLEAR);
                        writeRecord();
                        step.resolve(null);
                    } else {
                        // Read at failure time, not at registration: the coordinator (thread.mjs) exists before any
                        // step runs, and shutdown may begin while this very step is awaiting a closing resource.
                        const outcome = initFailureOutcome(err, ß.shutdown);
                        if (outcome.exit === null) {
                            step.interrupted = true;
                            (ß.notice || print.out)(outcome.notice, "at", step.stepname, step.resource || "");
                            writeRecord();
                            // Pitfall: the registration promise is left pending, not rejected. The process lives on
                            // through the coordinator's phases, and a rejection nobody handles would reach the
                            // unhandled-rejection trap as a red fault (exit 110) — the very report this path avoids.
                            interrupted = true;
                            break;
                        }
                        // The exit follows: the logger's line and đ's report are last words.
                        print.patiently(() => {
                            if (ß.err) ß.err("ERROR in BootManager.bootSequence()", step.stepname, step.resource || "");
                            else print.error($RED, "ERROR in BootManager.bootSequence()", step.stepname, step.resource || "", $CLEAR);
                            (đ || print.error)(err);
                        });
                        writeRecord();
                        step.reject(err);
                        process.exit(1);
                    }
                }
            }
            running = 0;
            bootPhases.setRunningStep(null);
            if (started && !interrupted) bootPhases.phase("boot-steps", lastEnd);
        });
        return { interrupted };
    }

    function getLastStep() {
        return last_step;
    }

    return { register, bootSequence, getLastStep };
}
