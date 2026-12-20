// @DOC Regression: the watcher's event queue (include/watchQueue.mjs) keeps order, survives a failing handler, recovers
// from an overflow with ONE rescan after the burst, and handles failing events in time linear in the backlog. The last
// check is the defect itself: with a promise-chain queue each ENOENT walked the whole pending chain for its async stack,
// so 8x the events cost ~60x the time and a busy tree pinned the thread.
//
// SAFE TO RUN ON A LIVE THREAD: pure. It starts no watcher, touches no registry or workspace, and its only I/O is
// realpath on a path that cannot exist. It takes about two seconds, most of it the scaling check.
import fsp from "node:fs/promises";
import { createWatchQueue } from "../include/watchQueue.mjs";

function assert(condition, message) {
    if (!condition) throw new Error("watch-queue: " + message);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MISSING = "/nonexistent-codepad-watch-queue-probe-" + process.pid;

// Time to drain n events whose handler fails the way a stale inotify event does.
async function drainFailing(n) {
    const started = performance.now();
    await new Promise((done) => {
        let handled = 0;
        const queue = createWatchQueue({
            handle: async () => {
                await fsp.realpath(MISSING).catch(() => {});
                if (++handled === n) done();
            },
            onError: done,
            recover: () => {},
            max: n + 1,
        });
        for (let i = 0; i < n; i++) queue.push(i);
    });
    return performance.now() - started;
}

export default async function () {
    // Order, and a throwing handler does not stop the queue.
    const seen = [];
    const errors = [];
    const ordered = createWatchQueue({
        handle: async (n) => {
            await sleep(n % 3);
            if (n === 2) throw new Error("boom");
            seen.push(n);
        },
        onError: (e) => errors.push(e),
        recover: () => assert(false, "recover called without an overflow"),
    });
    for (let i = 0; i < 6; i++) ordered.push(i);
    await sleep(50);
    assert(seen.join() === "0,1,3,4,5", "events out of order or lost: " + seen.join());
    assert(errors.length === 1, "the handler error was not reported once");

    // Overflow: the backlog is dropped, events keep being dropped while the burst lasts, then one rescan.
    let recovered = 0;
    let dropped = 0;
    const handled = [];
    const bursty = createWatchQueue({
        handle: async (n) => {
            await sleep(5);
            handled.push(n);
        },
        onError: (e) => assert(false, e.message),
        onOverflow: (n) => (dropped = n),
        recover: () => recovered++,
        max: 10,
        quietMs: 40,
        maxWaitMs: 1000,
    });
    for (let i = 0; i < 20; i++) bursty.push(i);
    assert(bursty.overflowed && dropped === 11, "overflow not detected at max + 1 pending");
    for (let i = 0; i < 5; i++) {
        await sleep(15); // inside quietMs: still the same burst
        bursty.push(100 + i);
    }
    assert(recovered === 0, "rescanned during the burst");
    await sleep(80);
    assert(recovered === 1 && !bursty.overflowed, "no single rescan after the burst went quiet");
    assert(!handled.some((n) => n >= 100), "an event dropped during the burst was handled");
    bursty.push(200);
    await sleep(30);
    assert(handled.includes(200), "events after the rescan are not handled");

    // A tree that never goes quiet still recovers by maxWaitMs.
    let late = 0;
    const endless = createWatchQueue({ handle: () => sleep(5), onError: () => {}, recover: () => late++, max: 2, quietMs: 50, maxWaitMs: 120 });
    for (let i = 0; i < 4; i++) endless.push(i);
    const until = Date.now() + 250;
    while (Date.now() < until && !late) {
        endless.push(0);
        await sleep(10);
    }
    assert(late === 1, "a never-quiet watcher was not rescanned by maxWaitMs");

    // Linear, not quadratic: 8x the failing events must cost well under the ~60x a chain costs.
    const small = await drainFailing(2000);
    const large = await drainFailing(16000);
    assert(large < small * 24, `failing events scale super-linearly: 2000 in ${small.toFixed(0)} ms, 16000 in ${large.toFixed(0)} ms`);
}
