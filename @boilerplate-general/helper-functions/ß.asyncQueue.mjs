// @DOC Per-owner sequential async queue — makes "N parallel handlers racing on one resource" impossible

/* @DOC

### `ß.asyncQueue({ maxDepth })`

Returns a sequential, in-order FIFO queue. Each enqueued async function runs
only after the previous one settles, regardless of how many concurrent callers
enqueue. This collapses a whole family of race conditions into a single
disciplined pattern.

Typical use: attach one queue per session / per-user / per-aggregate and
funnel every mutating handler through it — instead of protecting individual
check-then-set-with-await sites one at a time.

#### Usage

```javascript
const queue = ß.asyncQueue({ maxDepth: 100 });

// Multi-device handler — 3 devices can fire in parallel, queue serialises.
socket.on("fox:message", (msg, ack) => {
    queue.run(() => handleMessage(msg)).then(ack, ack);
});
```

#### API

| Method | Description |
|--------|-------------|
| `queue.run(fn)` | Enqueue. Returns a promise that settles with `fn()`'s result |
| `queue.depth()` | Current number of pending tasks (including the running one) |
| `queue.idle()` | Promise that resolves when the queue drains |

#### Backpressure

`maxDepth` is optional; when set, enqueuing on a full queue rejects
synchronously with a descriptive error. A slow downstream can't accumulate
unbounded work — the caller sees the pressure and decides (shed load,
surface to user, etc.).

#### Failure isolation

One task throwing doesn't break the chain: the caller of that task sees the
rejection via their returned promise, but later tasks still run.

*/

export default function asyncQueue({ maxDepth } = {}) {
    let tail = Promise.resolve();
    let depth = 0;

    const q = {};

    q.run = (fn) => {
        if (typeof maxDepth === "number" && depth >= maxDepth) {
            return Promise.reject(new Error("asyncQueue full — depth " + depth + " ≥ max " + maxDepth));
        }
        depth++;
        // .catch on `tail` so one failed task doesn't poison every
        // subsequent task in the chain — the caller of the failing task
        // still sees the rejection via the returned promise.
        const task = tail.catch(() => {}).then(() => fn()).finally(() => { depth--; });
        tail = task;
        return task;
    };

    q.depth = () => depth;
    q.idle = () => tail.catch(() => {});

    return q;
}
