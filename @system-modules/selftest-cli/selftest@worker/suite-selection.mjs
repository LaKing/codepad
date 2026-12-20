// @DOC Runner selection contract for `benchmark` and `once`: a benchmark is a reported skip unless run with benchmarks; a once-test runs only on its representative thread (absent elsewhere, not a skip) unless everywhere.
import assert from "node:assert/strict";

function harness() {
    const registry = ß.selftest.isolated();
    const add = (name, extra = {}) => registry.register({ module: "m", name, file: "fixture", ...extra, fn: async () => {} });
    return { registry, add };
}

const summary = (results) => results.map((r) => r.test + (r.skipped ? " skip:" + r.reason : r.pass ? " pass" : " fail"));

export default async function () {
    const { registry, add } = harness();
    add("plain");
    add("bench", { benchmark: "fixture: a measurement" });
    add("here", { once: ß.THREAD });
    add("elsewhere", { once: ß.THREAD + "-not-this-thread" });

    // The boot run: the benchmark is a SKIP with its reason, so the report still names it; the
    // other thread's once-test is not in the results at all, so the suite counts it on one thread.
    assert.deepEqual(summary(await registry.run({ concurrency: 1 })), ["m/plain pass", "m/bench skip:benchmark; runs only with --benchmarks", "m/here pass"], "the boot selection");

    assert.deepEqual(summary(await registry.run({ benchmarks: true, concurrency: 1 })), ["m/plain pass", "m/bench pass", "m/here pass"], "--benchmarks runs the measurement");
    assert.deepEqual(summary(await registry.run({ everywhere: true, concurrency: 1 })).at(-1), "m/elsewhere pass", "--everywhere runs another thread's once-test here");
}
