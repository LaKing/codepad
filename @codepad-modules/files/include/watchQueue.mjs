// @DOC Ordered event queue for one inotifywait watcher: handles events one at a time; on overflow drops the backlog and asks for one rescan
// Exports: createWatchQueue. Used by run@servers/load.mjs (one queue per started watcher) and selftest@servers/watch-queue.mjs.

// The backlog is an ARRAY drained by one loop, never a promise chain. With `queue = queue.then(...)` every
// pending event is a link of one chain, and V8 walks the pending chain to build the async stack of every
// error raised while an event runs. fs/promises re-captures the stack of each ENOENT, and a burst of
// events about paths already gone (a devpanel run deleting its worktree) raises them by the thousand. One
// error then cost O(backlog), the backlog grew faster than it drained, and the shared thread spent ~150 ms
// of every event-loop turn on stack traces — events processed days late, every terminal echo delayed.
//
// An overflow is not replayed. Past `max` pending events the backlog is dropped, further events are dropped
// until the watcher has been quiet for `quietMs` (or `maxWaitMs` has passed since the overflow, so a tree
// that never goes quiet still recovers), and `recover()` then rebuilds the state from disk once. That is
// inotify's own rule for IN_Q_OVERFLOW: after a lost event only a rescan is correct. Events arriving while
// `recover()` runs are queued and handled normally, the same concurrency a manual filetree reload has.
export function createWatchQueue({ handle, recover, onError, onOverflow, max = 20000, quietMs = 2000, maxWaitMs = 30000 }) {
    let queue = [];
    let head = 0;
    let draining = false;
    let overflow = null; // { since, timer } while events are dropped

    const drain = async () => {
        if (draining) return;
        draining = true;
        try {
            while (head < queue.length) {
                const item = queue[head];
                queue[head++] = undefined;
                // Compact now and then so a long drain does not keep every handled slot alive.
                if (head > 4096 && head * 2 > queue.length) {
                    queue = queue.slice(head);
                    head = 0;
                }
                try {
                    await handle(item);
                } catch (e) {
                    onError(e);
                }
            }
        } finally {
            draining = false;
        }
    };

    const settle = () => {
        clearTimeout(overflow.timer);
        const wait = Math.max(0, Math.min(quietMs, overflow.since + maxWaitMs - Date.now()));
        overflow.timer = setTimeout(async () => {
            overflow = null;
            try {
                await recover();
            } catch (e) {
                onError(e);
            }
        }, wait);
    };

    return {
        push(item) {
            if (overflow) return settle();
            queue.push(item);
            if (queue.length - head > max) {
                const dropped = queue.length - head;
                queue = [];
                head = 0;
                overflow = { since: Date.now(), timer: null };
                if (onOverflow) onOverflow(dropped);
                return settle();
            }
            drain();
        },
        get size() {
            return queue.length - head;
        },
        get overflowed() {
            return overflow !== null;
        },
    };
}
