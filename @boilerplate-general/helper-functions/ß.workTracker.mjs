// @DOC Background-work tracker — replaces anonymous fire-and-forget IIFEs with correlated, cancellable, observable work

/* @DOC

### `ß.workTracker({ emit, maxInFlight })`

Every ad-hoc `(async () => { try { … } catch (e) { đ(e); } })()` in the
codebase is an untraceable black hole: no correlation id, no progress
signal, no cancellation, no backpressure, and errors vanish into `đ()`.

The work tracker replaces that pattern with a first-class construct: each
background task gets a `workId`, emits start/done/error events, respects
a per-owner in-flight cap, and can be cancelled via `AbortSignal`.

#### Usage

```javascript
const tracker = ß.workTracker({
    emit: (type, payload) => dispatchEffect(type, payload),
    maxInFlight: 5,
});

// In a socket handler: ack instantly, run the actual work in the background
// WITH a correlation id the client can watch events for.
const { workId } = tracker.start("conversation.send", async ({ signal }) => {
    await Manager.Chat.addMessage({ sid, message });
    if (signal.aborted) return;
    await Manager.save();
});
return { workId };
```

The emitter receives `work.progress` / `work.done` / `work.error` with
`{ workId, taskType, ... }`. The client correlates these with the
ack's `workId` to present progress / results / failures. Note the
payload field is `taskType` (not `type`) so it doesn't collide with
the outer event envelope when the emitter spreads it.

#### API

| Method | Description |
|--------|-------------|
| `tracker.start(type, fn)` | Enqueue async work. `fn` receives `{ signal, workId }`. Returns `{ workId, promise }`. Errors are emitted via `work.error` and the returned promise rejects, but the tracker attaches an internal no-op handler so callers who drop the promise (the typical fire-and-forget pattern) do NOT trigger `unhandledRejection`. Awaiters that attach their own reaction still observe the rejection. |
| `tracker.cancel(workId)` | Abort a specific task — the signal flips, the caller observes and returns |
| `tracker.cancelAll()` | Abort every in-flight task (e.g. on session close) |
| `tracker.close()` | TERMINAL: abort all in-flight AND refuse future `start()` with a `WORK_TRACKER_CLOSED` error. Idempotent. Called by `commsessions.remove()` so a held tracker reference can't start new work after teardown. |
| `tracker.isClosed()` | Whether `close()` has been called |
| `tracker.get(workId)` | Inspect task meta — `{ workId, type, startedAt }` or `null` |
| `tracker.list()` | Every in-flight workId |
| `tracker.size()` | Count of in-flight tasks |
| `tracker.settle()` | Promise that resolves once every in-flight task (and any admitted meanwhile) has settled — use after `close()` when teardown must know the work has stopped writing |

#### Backpressure

`maxInFlight` is the per-tracker ceiling (default `10`). When reached,
`start()` throws — the caller decides: shed load, surface to user,
coalesce, retry with backoff. No silent queue-depth leak.

*/

export default function workTracker({ emit, maxInFlight = 10 } = {}) {
    const inFlight = new Map();
    let counter = 0;
    // 0713 R11 (Workstream A): a TERMINAL closed state. Canonical-lookup revocation alone can't stop a caller
    // that already holds a tracker reference from starting new (paid, uncancellable) work after the session
    // was removed — so `close()` marks the tracker dead and `start()` refuses on a closed tracker with a typed
    // code. commsessions.remove() closes it synchronously before teardown.
    let closed = false;
    // 0713 R11 (Workstream A): the emitter is LATE-BINDABLE. The FIRST caller to create a session's tracker may
    // have no emitter (e.g. handleUpload's fire-and-forget thumbnail work), and ensureWork returns that same
    // tracker to later callers — so conversation work would be permanently silent. `bindEmit` attaches an
    // emitter the first time one is offered, so the tracker's work.* events reach the client thereafter.
    let emitFn = emit || null;

    const tracker = {};
    tracker.bindEmit = (fn) => { if (!emitFn && typeof fn === "function") emitFn = fn; };

    tracker.start = (type, fn) => {
        if (closed) {
            const err = new Error("workTracker closed — session torn down");
            err.code = "WORK_TRACKER_CLOSED";
            throw err;
        }
        if (inFlight.size >= maxInFlight) {
            const err = new Error("workTracker full — " + inFlight.size + " ≥ max " + maxInFlight);
            err.code = "WORK_TRACKER_FULL";
            throw err;
        }

        const workId = type + "#" + (++counter);
        const controller = new AbortController();
        const startedAt = Date.now();

        // 0713 R11: CAPTURE the emitter AT START. A late bindEmit() must only affect FUTURE tasks — otherwise
        // an emitter-less task (e.g. a thumbnail job) that later has an emitter bound to the tracker would
        // emit an ORPHAN terminal event with no matching progress/ack for that emitter. This task's events
        // always go to whatever emitter existed when it started (or nowhere).
        const taskEmit = emitFn;
        const emitTask = (t, payload) => { if (!taskEmit) return; try { taskEmit(t, payload); } catch (e) { ß.err("workTracker emit " + t + " failed:", e?.message || e); } };

        const promise = Promise.resolve()
            .then(() => fn({ signal: controller.signal, workId }))
            .then((result) => {
                // 0713 R11 (Workstream A): a task that COMPLETED but was aborted mid-flight reports a terminal
                // `work.cancelled`, not a misleading `work.done` — the caller / client can tell a cooperative
                // cancellation from a real completion.
                if (controller.signal.aborted) emitTask("work.cancelled", { workId, taskType: type });
                else emitTask("work.done", { workId, taskType: type, result });
                return result;
            }, (err) => {
                // 0713 R11: distinguish a REAL cancellation (a recognized AbortError raised BECAUSE of the
                // abort) from an incidental failure that merely rejected after an abort (EIO/DB) — the latter
                // is still work.error, with aborted:true. Only a recognized cancellation → terminal
                // work.cancelled (non-red). A cooperative cancel that RETURNS (not throws) is handled above.
                const isCancel = controller.signal.aborted && (err?.name === "AbortError" || err?.code === "ABORT_ERR");
                if (isCancel) { emitTask("work.cancelled", { workId, taskType: type }); throw err; }
                const message = err?.message || String(err);
                const code = err?.code; // 0713 R11: keep typed codes (e.g. CHAT_DISPOSED) across the protocol
                emitTask("work.error", { workId, taskType: type, message, code, aborted: controller.signal.aborted });
                // 0713 R11: recognized cancellation already returned above, so EVERY remaining failure is a
                // genuine work.error — including an abort-PLUS-real-error (EIO/DB), whose secondary failure has
                // no observer while clients are deferred. Log it server-side (red) with correlation REGARDLESS
                // of abort state. Skip only an EXPECTED lifecycle refusal (err.expected — e.g. CHAT_DISPOSED, a
                // client-facing work.error but not a server incident) or a test's expectDenied probe.
                const suppress = err?.expected || ß.context()?.expectDenied;
                if (!suppress) ß.err("workTracker task failed [" + type + " " + workId + "]" + (code ? " (" + code + ")" : "") + ": " + message);
                throw err;
            })
            .finally(() => { inFlight.delete(workId); });

        // Side-effect no-op handler so callers that drop the returned
        // promise (the canonical fire-and-forget pattern — return only
        // workId from the ack and let the client correlate via work.*
        // events) don't crash the process with unhandledRejection. The
        // rejection is still observable: callers that *do* attach
        // `await` / `.then` / `.catch` get their own reaction on the
        // same promise and still see the error. work.error has already
        // been emitted to the channel by the failure handler above, so
        // observability isn't affected — this only stops Node from
        // treating the dropped promise as escaped.
        promise.catch(() => {});

        // 0713 R11 (Workstream A): REGISTER the task before emitting work.progress — a synchronous emitter
        // that reacts to the progress event by calling close() must be able to abort THIS task (it can only
        // do so if it's already in `inFlight`). Payload uses `taskType` NOT `type` (an inner `type` would
        // clobber the emitter's event envelope — fox-effects logged "unknown effect type" for every emission).
        inFlight.set(workId, { type, controller, promise, startedAt });
        emitTask("work.progress", { workId, taskType: type, phase: "started" });
        return { workId, promise };
    };

    tracker.cancel = (workId) => {
        const w = inFlight.get(workId);
        if (!w) return false;
        w.controller.abort();
        return true;
    };

    tracker.cancelAll = () => {
        for (const w of inFlight.values()) w.controller.abort();
    };

    // Terminal: abort every in-flight task AND refuse all future start()s (WORK_TRACKER_CLOSED). Idempotent.
    tracker.close = () => {
        if (closed) return;
        closed = true;
        for (const w of inFlight.values()) w.controller.abort();
    };
    tracker.isClosed = () => closed;

    tracker.get = (workId) => {
        const w = inFlight.get(workId);
        if (!w) return null;
        return { workId, type: w.type, startedAt: w.startedAt };
    };

    tracker.list = () => [...inFlight.keys()];
    tracker.size = () => inFlight.size;

    // Await the settlement of every in-flight task, including tasks admitted while waiting. Aborting does
    // not stop a task that ignores its signal (a libvips encode, an ffmpeg child), so teardown that must
    // know the work has actually finished writing awaits this after close(). Never rejects.
    tracker.settle = async () => {
        while (inFlight.size > 0) await Promise.allSettled([...inFlight.values()].map((w) => w.promise));
    };

    return tracker;
}
