// @DOC Per-thread boot timing records in boot-phases.log beside boot.log: phases from process start to ready, boot-step parts, readiness sends
/* @DOC
## Boot phase records
`runtime/log/<run>/threads/<starter>.<thread>/<attempt>/boot-phases.log` holds JSON lines in boot.log's format (`when`, whole-millisecond
`elapsedMs`). Every time is `performance.now()` rounded once: milliseconds since process start, monotonic.

- `kind: "phase"`: `phase, startMs, endMs`. Contiguous from 0: process-start-to-init, core-setup, load-repositories,
  load-collections-{general,loaders,modules}, load-deferred-modules, to-first-step, boot-steps, steps-to-ready, ready-to-signalled.
- `kind: "step-part"`: `sequence, resource, stepname, attempt, part, startMs, endMs[, failed]`, written for a step that called
  `step.mark(part)`. The parts run from `prelude` to `remainder` without gaps and sum exactly to that step's boot.log `elapsedMs`.
- `kind: "hook"`: one handler of a hook chain timed inside a part (`hook`: collection/module/loader/file).
- `kind: "ready-send"`: `ordinal, startedMs, handedOffMs, duringStep[, error]` for every `thread:ready` send. `handedOffMs` is when the
  message was handed to the IPC channel, not when the master received or acted on it. Written asynchronously: read by `ordinal`.
*/
// State: per process. Writers are thread.mjs (phases before and after the boot sequence), core/boot-manager.mjs (step phases, the
// running step, step parts) and core/child-process-ipc.mjs (ready-send). Callers see nothing but the records. A thread restart is a new
// process with a new attempt directory, so nothing carries over.

import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import * as print from "../logging/include/print.mjs";

let cursor = 0;
let running = null;
let ordinal = 0;
let queue = Promise.resolve();

// Pitfall: BPLOG is read at write time, not at import: a harness sets it after importing core.
const file = () => path.join(process.env.BPLOG, "boot-phases.log");
const ms = (t) => Math.round(t);
const line = (record) => JSON.stringify({ when: new Date().toISOString(), ...record }) + "\n";

// Phase records closed with { later: true }: written by the next append, so the write lands after the boundary they close.
const held = [];

function append(records) {
    records = held.splice(0).concat(records);
    if (records.length === 0) return;
    try {
        fs.appendFileSync(file(), records.map(line).join(""), "utf8");
    } catch (err) {
        print.error("Cannot append boot phase record", err?.message);
    }
}

// Closes the phase that began where the previous one ended. { later: true } holds the record for the next append.
export function phase(name, endAt = performance.now(), { later = false } = {}) {
    const startMs = cursor;
    cursor = ms(endAt);
    const record = { kind: "phase", phase: name, startMs, endMs: cursor, elapsedMs: cursor - startMs };
    if (later) held.push(record);
    else append([record]);
}

export function setRunningStep(sequence) {
    running = sequence;
}

// The marks of one step. mark() only reads the clock: the records are written by flush(), outside the measured operations.
// t0 is the sample the step's boot.log elapsedMs starts from, and remainder(tEnd) ends at the sample it ends at, so the parts sum to it.
export function stepMarks(step, t0) {
    const pending = [];
    let at = ms(t0);
    let attempt = 1;
    let calledAt = t0;
    let attemptMarked = false;
    let marked = false;

    function push(part, end, extra = {}) {
        const endMs = ms(end);
        const base = { sequence: step.sequence, resource: step.resource, attempt, part };
        const record = { kind: "step-part", ...base, stepname: step.stepname, startMs: at, endMs, elapsedMs: endMs - at };
        if (extra.failed) record.failed = true;
        pending.push(record);
        for (const h of extra.hooks || []) {
            const hook = { kind: "hook", ...base, hook: h.hook, elapsedMs: ms(h.elapsedMs) };
            if (h.failed) hook.failed = true;
            pending.push(hook);
        }
        at = endMs;
    }

    function flush() {
        append(pending.splice(0));
    }

    return {
        // BootManager, right before each call of the step function: what precedes the first mark of the attempt is its prelude.
        attempt(n, now) {
            attempt = n;
            calledAt = now;
            attemptMarked = false;
        },
        mark(part, extra) {
            const now = performance.now();
            if (!attemptMarked) push("prelude", calledAt);
            attemptMarked = marked = true;
            push(part, now, extra);
        },
        flush,
        remainder(tEnd) {
            if (marked) push("remainder", tEnd);
            flush();
        },
    };
}

// Called right before process.send of a thread:ready. The returned function is called after the send's promise resolved; it only
// queues the write, so nothing awaited on the readiness path waits on storage. The chain keeps the lines in order as a convenience.
export function readySend() {
    const record = { kind: "ready-send", ordinal: ++ordinal, startedAt: performance.now(), duringStep: running };
    return (handedOffAt, err) => {
        queue = queue
            .then(() => {
                const { startedAt, ...rest } = record;
                const out = { ...rest, startedMs: ms(startedAt), handedOffMs: ms(handedOffAt), elapsedMs: ms(handedOffAt) - ms(startedAt) };
                if (err) out.error = String(err?.message || err).slice(0, 500);
                return fs.promises.appendFile(file(), line(out), "utf8");
            })
            .catch((e) => print.error("Cannot append boot phase record", e?.message));
    };
}
