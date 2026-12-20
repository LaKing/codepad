// @DOC Runner phase contract for the tester's two-phase run: "isolated" runs only isolated tests, each its own unit; "shared" runs the rest; no phase runs all; a serial module's tests are never isolated.
import assert from "node:assert/strict";

const turn = () => new Promise((resolve) => setImmediate(resolve));

// An isolated registry with instrumented tests: each records its start and end and yields a few
// event-loop turns, so tests that may run side by side do.
function harness() {
    const registry = ß.selftest.isolated();
    const events = [];
    function add(module, name, extra = {}) {
        const key = module + "/" + name;
        registry.register({
            module,
            name,
            file: "fixture",
            ...extra,
            fn: async () => {
                events.push({ at: "start", key });
                for (let i = 0; i < 3; i++) await turn();
                events.push({ at: "end", key });
            },
        });
    }
    return { registry, events, add };
}

const ran = (results) => results.map((r) => r.test);

async function fullSweep() {
    const { registry, events, add } = harness();
    add("m", "shared");
    add("m", "first", { isolated: "own process" });
    add("m", "second", { isolated: "own scratch", heavy: "slow fixture" });
    add("m", "bench", { benchmark: "measurement" });
    add("m", "held", { destructive: true });

    const options = { filter: [], benchmarks: true, concurrency: 2 };
    const results = await registry.run(options);
    assert.deepEqual(ran(results), ran(registry.plan(options)), "the full report preserves the plan and all skips");
    assert.ok(results.slice(0, 4).every((entry) => entry.pass));
    assert.ok(results[4].skipped);
    if (ß.config?.selftest?.runner?.lanes !== 1) {
        assert.deepEqual(
            events.slice(0, 2).map((e) => e.at),
            ["start", "start"],
        );
        assert.deepEqual(
            events
                .slice(0, 2)
                .map((e) => e.key)
                .sort(),
            ["m/first", "m/second"],
        );
        assert.deepEqual(
            events.slice(2, 4).map((e) => e.at),
            ["end", "end"],
        );
        assert.deepEqual(events[4], { at: "start", key: "m/shared" });
    } else assert.equal(events[0].key, "m/shared");

    for (const override of [{ concurrency: 1 }, { benchmarks: false }, { filter: ["m/"] }, { first: ["m/shared"] }]) {
        events.length = 0;
        assert.deepEqual(ran(await registry.run({ ...options, ...override })), ran(results));
        assert.deepEqual(
            events.slice(0, 2).map((e) => e.key),
            ["m/shared", "m/shared"],
        );
    }
}

export default async function () {
    await fullSweep();
    const { registry, events, add } = harness();
    add("m1", "a", { isolated: "private scratch" });
    add("m1", "b", { isolated: "private scratch" });
    add("m1", "c");
    add("m2", "d", { isolated: "declared, but its module is serial" });
    registry.serialModule("m2", "fixture: the whole module runs alone");

    // Isolated phase: only the isolated tests of non-serial modules, and two of the SAME module run
    // side by side — module order does not bind them.
    const isolated = await registry.run({ phase: "isolated", concurrency: 2 });
    assert.deepEqual(ran(isolated), ["m1/a", "m1/b"], "the isolated phase runs exactly the isolated tests");
    assert.ok(
        isolated.every((r) => r.pass),
        "isolated phase: " + JSON.stringify(isolated),
    );
    const firstEnd = events.findIndex((e) => e.at === "end");
    assert.equal(events.slice(0, firstEnd).filter((e) => e.at === "start").length, 2, "isolated tests of one module overlap: " + JSON.stringify(events));

    // Shared phase: every other test, a serial module's declared-isolated test included.
    assert.deepEqual(ran(await registry.run({ phase: "shared", concurrency: 2 })), ["m1/c", "m2/d"], "the shared phase runs every non-isolated test");

    // No phase: all tests, in registration order — single-lane behaviour unchanged.
    assert.deepEqual(ran(await registry.run({ concurrency: 2 })), ["m1/a", "m1/b", "m1/c", "m2/d"], "without a phase every test runs");

    events.length = 0;
    const drive = await registry.run({ filter: ["m1/", "m2/"], includeTreeWide: true, skipHeavy: true, concurrency: 2 });
    assert.deepEqual(ran(drive), ["m1/a", "m1/b", "m1/c", "m2/d"]);
    assert.ok(drive.every((entry) => entry.pass));
    if (ß.config?.selftest?.runner?.lanes !== 1) {
        assert.deepEqual(
            events.slice(0, 2).map((e) => e.key),
            ["m1/a", "m1/b"],
        );
        assert.ok(
            events.slice(0, 4).every((e) => ["m1/a", "m1/b"].includes(e.key)),
            "shared fixtures start after both private tests end",
        );
        // A live body left by an earlier run must give the shared phase one recorded quarantine.
        for (const serial of [false, true]) {
            let release;
            const body = new Promise((resolve) => {
                release = resolve;
            });
            const { registry: held, add: register, events: starts } = harness();
            held.register({ module: "old", name: "held", file: "fixture", serial, fn: () => body });
            register("next", "a", { isolated: true });
            register("next", "b", { isolated: true });
            register("next", "shared");
            try {
                const [timedOut] = await held.run({ filter: "old/", testDeadlineMs: 40, orphanGraceMs: 0 });
                assert.equal(timedOut.timedOut, true);
                const next = await held.run({ filter: "next/", includeTreeWide: true, skipHeavy: true, concurrency: 2 });
                assert.deepEqual(
                    next.filter((r) => r.pass === false).map((r) => r.test),
                    ["(orphan-quarantine)"],
                );
                assert.ok(next.find((r) => r.test === "next/shared").skipped);
                assert.ok(!starts.some((e) => e.key === "next/shared"));
            } finally {
                release();
            }
        }
    }
}
