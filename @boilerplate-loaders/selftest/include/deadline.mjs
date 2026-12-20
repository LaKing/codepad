// @DOC Selftest per-test deadline race and the registry's orphans: test bodies that outlived their deadline and still run

// JavaScript cannot cancel a test body, so a deadline only stops WAITING for it. `TIMED_OUT` is what the race
// resolves to then; the body's own value or throw passes through unchanged when it settles in time.
export const TIMED_OUT = Symbol("selftest deadline");

export function raceDeadline(body, ms) {
    let timer;
    let end;
    const deadline = new Promise((resolve) => {
        end = resolve;
        timer = setTimeout(() => resolve(TIMED_OUT), ms);
    });
    // The deadline settles too. A promise that nothing can settle any more would count as open work of an observed test whose
    // body runs another registry (observationAccount.mjs).
    return Promise.race([body, deadline]).finally(() => {
        clearTimeout(timer);
        end();
    });
}

// Resolves when every promise in `list` has settled, `until` (epoch ms) has passed, or `signal` aborted —
// whichever comes first. Never rejects; leaves no timer or listener behind.
export function waitFor(list, until, signal) {
    if (list.length === 0 || Date.now() >= until || signal?.aborted) return Promise.resolve();
    return new Promise((resolve) => {
        let timer;
        const done = () => {
            clearTimeout(timer);
            signal?.removeEventListener("abort", done);
            resolve();
        };
        timer = setTimeout(done, until - Date.now());
        signal?.addEventListener("abort", done, { once: true });
        Promise.allSettled(list).then(done);
    });
}

// One registry's orphans. They outlive the run that started them: the list belongs to the registry, so a
// later run sees an orphan of an earlier one (orphanRules.mjs, R3/R4). An orphan leaves the list when its
// body settles; `onSettle(orphan, outcome)` is told, for the slow-test trail in tests.log.
export function createOrphans(onSettle = () => {}) {
    const live = new Set();
    function add({ key, exclusive, runId, graceMs, body }) {
        const timedOutAt = Date.now();
        const orphan = { key, exclusive, runId, timedOutAt, graceUntil: timedOutAt + graceMs, settled: null };
        orphan.settled = Promise.resolve(body).then(
            (value) => finish(orphan, { value }),
            (error) => finish(orphan, { error }),
        );
        live.add(orphan);
        return orphan;
    }
    function finish(orphan, outcome) {
        live.delete(orphan);
        try {
            onSettle(orphan, outcome);
        } catch {
            // a notice about an orphan must not become an unhandled rejection
        }
    }
    const alive = () => [...live];
    return {
        add,
        alive,
        exclusiveAlive: () => alive().filter((o) => o.exclusive),
        isAlive: (orphan) => live.has(orphan),
        // Waits for `orphans` up to the latest of their grace limits, or until `signal` aborts.
        wait: (orphans, signal) => waitFor(orphans.map((o) => o.settled), Math.max(0, ...orphans.map((o) => o.graceUntil)), signal),
    };
}
