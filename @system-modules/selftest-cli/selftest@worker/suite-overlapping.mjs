// @DOC Runner overlapping() contract: a registry names the tests running now or ended since a moment, keeps a finished one until it ages out of its last 32 runs, and never forgets a running one
import assert from "node:assert/strict";

export default async function () {
    const registry = ß.selftest.isolated();
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    let seen;
    registry.register({ module: "o", name: "done", file: "fixture", fn: async () => {} });
    registry.register({
        module: "o",
        name: "probe",
        file: "fixture",
        fn: async () => {
            seen = registry.overlapping(0).map((r) => r.key + ":" + (r.running ? "running" : "ended"));
            await gate;
        },
    });
    const before = Date.now();
    const run = registry.run({ concurrency: 1 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();
    await run;

    assert.deepEqual(seen, ["o/done:ended", "o/probe:running"], "a finished test and the running one are both named");
    assert.deepEqual(
        registry.overlapping(before).map((r) => r.key),
        ["o/done", "o/probe"],
        "both ended at or after the moment before the run",
    );
    assert.equal(registry.overlapping(Date.now() + 1000).length, 0, "nothing ended after a later moment");
    assert.ok(registry.overlapping(before).every((r) => r.running === false && r.ms >= 0));

    const many = ß.selftest.isolated();
    for (let i = 0; i < 40; i++) many.register({ module: "m" + i, name: "t", file: "fixture", fn: async () => {} });
    await many.run({ concurrency: 1 });
    const kept = many.overlapping(0).map((r) => r.key);
    assert.equal(kept.length, 32, "a registry remembers its last 32 finished runs");
    assert.equal(kept[0], "m8/t", "the oldest runs age out first");
}
