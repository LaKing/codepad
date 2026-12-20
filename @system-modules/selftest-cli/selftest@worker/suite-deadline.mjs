// @DOC Runner deadline contract: a test past testDeadlineMs is a named FAIL with its time, its group is skipped, others go on; orphans of exclusive tests quarantine the registry (also after an abort and across runs); the lease is released within a bound.
import assert from "node:assert/strict";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function hold() {
    let release;
    const promise = new Promise((resolve) => {
        release = resolve;
    });
    return { promise, release };
}

// Margins are generous: the boot run shares the thread with other modules' tests on a throttled container.
const SLACK_MS = 1000;
const byTest = (results) => Object.fromEntries(results.map((r) => [r.test, r]));

// A registry whose serial test S swaps `shared.value` while its body runs, the way process-failure-contract swaps
// console methods, and whose other tests record what they saw. `count` counts bodies started.
function swapping(gate) {
    const registry = ß.selftest.isolated();
    const shared = { value: "original", seen: [], count: 0, settledAt: null };
    registry.register({
        module: "s",
        name: "S",
        file: "fixture",
        serial: "swaps shared.value while it runs",
        fn: async () => {
            shared.count++;
            shared.value = "swapped";
            try {
                await gate.promise;
            } finally {
                shared.value = "original";
                shared.settledAt = Date.now();
            }
        },
    });
    for (const n of ["1", "2"]) registry.register({ module: "m", name: n, file: "fixture", fn: async () => (shared.count++, shared.seen.push(shared.value)) });
    return { registry, shared };
}

export default async function () {
    // AC1: the FAIL names the test and its time, the rest of its module is a SKIP, another module goes on, the
    // report keeps registration order — sequential and concurrent alike.
    for (const concurrency of [1, 3]) {
        const gate = hold();
        const registry = ß.selftest.isolated();
        registry.register({ module: "a", name: "slow", file: "fixture", fn: () => gate.promise });
        registry.register({ module: "a", name: "next", file: "fixture", fn: async () => {} });
        registry.register({ module: "b", name: "fine", file: "fixture", fn: async () => {} });
        try {
            const results = await registry.run({ testDeadlineMs: 50, orphanGraceMs: 50, concurrency });
            assert.deepEqual(
                results.map((r) => r.test),
                ["a/slow", "a/next", "b/fine"],
            );
            const r = byTest(results);
            assert.equal(r["a/slow"].pass, false);
            assert.equal(r["a/slow"].timedOut, true);
            assert.ok(r["a/slow"].ms >= 45, "elapsed time is the test's own: " + r["a/slow"].ms);
            assert.match(r["a/slow"].error, /exceeded its 50ms selftest deadline \(elapsed \d+ms\)/);
            assert.equal(r["a/next"].skipped, true);
            assert.match(r["a/next"].reason, /not run: a\/slow exceeded its 50ms deadline earlier in this group/);
            assert.equal(r["b/fine"].pass, true);
            assert.equal(registry.running(), false, "the lease is released");
        } finally {
            gate.release();
        }
    }

    // inFlight(): a running test while it runs, an overdue orphan after its deadline; a cancelled run starts nothing.
    {
        const gate = hold();
        const registry = ß.selftest.isolated();
        registry.register({ module: "f", name: "busy", file: "fixture", fn: () => gate.promise });
        const pending = registry.run({ testDeadlineMs: 80, orphanGraceMs: 0 });
        await sleep(20);
        assert.deepEqual(
            registry.inFlight().map((t) => [t.key, t.overdue]),
            [["f/busy", false]],
        );
        await pending;
        assert.deepEqual(
            registry.inFlight().map((t) => [t.key, t.overdue]),
            [["f/busy", true]],
        );
        gate.release();
        await sleep(10);
        const controller = new AbortController();
        controller.abort(new Error("test cancel"));
        const cancelled = await registry.run({ signal: controller.signal });
        assert.equal(cancelled[0].skipped, true);
        assert.match(cancelled[0].reason, /not run: run cancelled \(test cancel\)/);
        assert.equal(registry.running(), false);
    }

    // R1: a serial orphan that settles within its grace keeps the gate until it settles, then the run goes on.
    {
        const gate = hold();
        const { registry, shared } = swapping(gate);
        setTimeout(gate.release, 120);
        const results = byTest(await registry.run({ testDeadlineMs: 50, orphanGraceMs: 5000, concurrency: 1 }));
        assert.equal(results["s/S"].timedOut, true);
        assert.equal(results["m/1"].pass, true, JSON.stringify(results["m/1"]));
        assert.deepEqual(shared.seen, ["original", "original"], "no test saw the serial test's swapped state");
    }

    // R3/R4 with an abort during the grace: run 1 returns at the abort, run 2 starts at once and starts nothing,
    // reports the quarantine and is not suite-busy; once the orphan settles, run 3 runs normally.
    {
        const gate = hold();
        const { registry, shared } = swapping(gate);
        try {
            const controller = new AbortController();
            setTimeout(() => controller.abort(new Error("caller gone")), 70);
            const t1 = Date.now();
            const first = byTest(await registry.run({ testDeadlineMs: 50, orphanGraceMs: 30000, concurrency: 1, signal: controller.signal }));
            assert.ok(Date.now() - t1 < 70 + SLACK_MS, "run 1 ends at the abort, not at the grace: " + (Date.now() - t1) + "ms");
            assert.equal(first["s/S"].timedOut, true);
            assert.match(first["m/1"].reason, /not run: exclusive orphan s\/S still running/);
            assert.equal(registry.running(), false);
            const before = shared.count;
            const t2 = Date.now();
            const second = await registry.run({ testDeadlineMs: 50, orphanGraceMs: 30000, concurrency: 1 });
            assert.ok(Date.now() - t2 < SLACK_MS, "a quarantined run returns at once: " + (Date.now() - t2) + "ms");
            assert.ok(!second.some((r) => r.test === "(suite-busy)"), "never suite-busy because of an orphan");
            assert.equal(shared.count, before, "no test body started beside the live serial body");
            const quarantine = second.find((r) => r.test === "(orphan-quarantine)");
            assert.ok(quarantine && quarantine.pass === false, JSON.stringify(second));
            assert.match(quarantine.error, /s\/S \(timed out \d+s ago\)/);
            for (const key of ["s/S", "m/1", "m/2"]) assert.match(byTest(second)[key].reason, /exclusive orphan s\/S still running/);
        } finally {
            gate.release();
        }
        await sleep(20);
        const third = await registry.run({ testDeadlineMs: 1000, concurrency: 1 });
        assert.ok(
            third.every((r) => r.pass === true),
            JSON.stringify(third),
        );
        assert.deepEqual(shared.seen, ["original", "original"]);
    }

    // A test not run because of an orphan spoils its group: in a serial module, s/use is a SKIP naming s/setup and
    // never runs, even though the orphan is released the moment s/setup is reported (it may settle before s/use).
    {
        const gate = hold();
        const registry = ß.selftest.isolated();
        const ran = [];
        registry.serialModule("s", "s/use depends on s/setup's fixture");
        registry.register({ module: "a", name: "A", file: "fixture", fn: () => gate.promise });
        registry.register({ module: "s", name: "setup", file: "fixture", fn: async () => ran.push("setup") });
        registry.register({ module: "s", name: "use", file: "fixture", fn: async () => ran.push("use") });
        try {
            const onResult = (entry) => entry.test === "s/setup" && gate.release();
            const results = byTest(await registry.run({ testDeadlineMs: 50, orphanGraceMs: 60, concurrency: 1, onResult }));
            assert.match(results["s/setup"].reason, /not run: orphan a\/A still running/);
            assert.equal(results["s/use"].skipped, true);
            assert.match(results["s/use"].reason, /not run: s\/setup was not run earlier in this group/);
            assert.deepEqual(ran, [], "no test of the spoiled group ran");
        } finally {
            gate.release();
        }
    }

    // R2/R5: a serial test queued behind a NON-exclusive orphan starts only after it settled; when it does not
    // settle within the grace the serial test is a SKIP naming it, and a non-exclusive test still runs.
    for (const settles of [true, false]) {
        const gate = hold();
        const registry = ß.selftest.isolated();
        const marks = {};
        registry.register({ module: "a", name: "A", file: "fixture", fn: () => gate.promise.then(() => (marks.settled = Date.now())) });
        registry.register({ module: "s", name: "S", file: "fixture", serial: "must not start beside a live body", fn: async () => (marks.serial = Date.now()) });
        registry.register({ module: "b", name: "x", file: "fixture", fn: async () => {} });
        if (settles) setTimeout(gate.release, 100);
        try {
            const results = byTest(await registry.run({ testDeadlineMs: 50, orphanGraceMs: settles ? 5000 : 60, concurrency: 1 }));
            assert.equal(results["a/A"].timedOut, true);
            if (settles) {
                assert.equal(results["s/S"].pass, true);
                assert.ok(marks.serial >= marks.settled, "the serial test started after the orphan settled");
            } else {
                assert.equal(results["s/S"].skipped, true);
                assert.match(results["s/S"].reason, /not run: orphan a\/A still running .*exclusive test cannot start beside it/);
                assert.equal(marks.serial, undefined);
            }
            assert.equal(results["b/x"].pass, true, "a non-exclusive test may run beside a non-exclusive orphan");
        } finally {
            gate.release();
        }
    }
}
