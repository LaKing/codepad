// @DOC Selftest scheduler — runs module groups concurrently under a reader/writer gate; serial tests and serial modules run alone

// The gate is FIFO: a shared request queued behind a waiting exclusive one waits too, so a serial
// test cannot be starved by the steady stream of other modules' tests, and nothing starts while it
// runs. A holder never waits on the gate again before releasing it, so the gate cannot deadlock.
function createGate() {
    let readers = 0;
    let writer = false;
    const waiting = [];
    function pump() {
        while (waiting.length > 0) {
            const next = waiting[0];
            if (next.exclusive) {
                if (writer || readers > 0) return;
                writer = true;
                waiting.shift().resolve();
                return;
            }
            if (writer) return;
            readers++;
            waiting.shift().resolve();
        }
    }
    return {
        acquire(exclusive) {
            return new Promise((resolve) => {
                waiting.push({ exclusive, resolve });
                pump();
            });
        },
        release(exclusive) {
            if (exclusive) writer = false;
            else readers--;
            pump();
        },
    };
}

// `items` are `{ index, t }` in registration order; `runOne(t)` never throws and returns the
// result object, which lands in `results[index]`, so the report keeps registration order whatever
// the execution order was.
//
// The unit is the module: one module's tests run one after another, in registration order, because
// tests of a module share fixtures and may depend on each other's order. Different modules run side
// by side, at most `concurrency` at a time. Larger groups start first (a cheap longest-first proxy:
// a big module starting last would set the suite's tail), except that a group holding a key in
// `first` (tests that failed in the caller's previous run) starts before every other: a repeated
// failure shows minutes earlier. Next come groups holding a `heavy` test (a verdict test declared far
// longer than its neighbours, its reason the measured time): in the tester's isolated phase every test
// is its own one-item group, so size says nothing there, and a heavy test registered late would run
// past everything else and set that phase's end; started first, the others fill the remaining slots
// beside it. The declaration is the signal because it needs no history: a fresh instance has no
// previous run to take durations from. Only whole groups move; inside a group the order stays
// registration order, and results keep registration order whatever ran first. With concurrency 1
// nothing moves, since 1 means strictly registration order.
// `t.serial` makes one test exclusive; a module in `serialModules` holds the gate exclusively for
// its whole group.
//
// Threads are not scheduled here: each thread runs its own registry. The tester runs only isolated
// tests on several threads at once (include/suiteLanes.mjs in tester@dev); every other test runs
// one thread at a time, so it never runs on two threads at once.
export async function schedule(items, results, { concurrency, runOne, serialModules, first = new Set(), phase }) {
    if (concurrency <= 1) {
        for (const { index, t } of items) results[index] = await runOne(t);
        return;
    }
    const groups = new Map();
    for (const item of items) {
        const group = item.t.group ?? item.t.module;
        if (!groups.has(group)) groups.set(group, []);
        groups.get(group).push(item);
    }
    const leads = (group) => (group.some(({ t }) => first.has(t.key)) ? 1 : 0);
    const heavy = (group) => (group.some(({ t }) => Boolean(t.heavy)) ? 1 : 0);
    const queue = [...groups.values()].sort((a, b) => leads(b) - leads(a) || heavy(b) - heavy(a) || b.length - a.length);
    const gate = createGate();
    // In a wide whole-suite run, reopening the gate after every consecutive serial test
    // lets one more reader per lane start, then drains them all over again. Ask once
    // for a bounded run of neighbours. Queued groups get their turn before the next
    // request. Leave the failed-first path and narrow runs at one test per request.
    const serialLimit = phase === "middle" && concurrency >= 4 && !first.size ? 4 : 1;

    async function runGroup(group) {
        if (serialModules.has(group[0].t.module)) {
            await gate.acquire(true);
            try {
                for (const { index, t } of group) results[index] = await runOne(t);
            } finally {
                gate.release(true);
            }
            return;
        }
        for (let at = 0; at < group.length; ) {
            const exclusive = Boolean(group[at].t.serial);
            const end = Math.min(group.length, at + serialLimit);
            await gate.acquire(exclusive);
            try {
                // Still call runOne for every entry, including cancellation, deadline
                // and orphan checks after a failed predecessor in the same request.
                do {
                    const { index, t } = group[at++];
                    results[index] = await runOne(t);
                } while (exclusive && at < end && group[at].t.serial);
            } finally {
                gate.release(exclusive);
            }
        }
    }

    async function worker() {
        for (let group = queue.shift(); group; group = queue.shift()) await runGroup(group);
    }

    // allSettled, not all: the caller releases the suite lease when this returns, so it must not
    // return while any worker still has a test in flight, even if another worker failed. The
    // other workers keep draining the shared queue; the first failure is rethrown afterwards.
    // Bounded: the runner's `runOne` resolves every test by its deadline (include/deadline.mjs), and a
    // gate it holds while waiting for a timed-out body is released by include/orphanRules.mjs.
    const settled = await Promise.allSettled(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
    const failed = settled.find((s) => s.status === "rejected");
    if (failed) throw failed.reason;
}
