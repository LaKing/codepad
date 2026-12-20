// @DOC Runner contract of the stage driver's lead, middle and tail phases: together they are the unphased run in the same module order, only isolated tests leave the middle, and a timeout in one phase still skips the module's later tests in the next.
import assert from "node:assert/strict";

const keys = (results) => results.map((r) => r.test);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function harness() {
    const registry = ß.selftest.isolated();
    const started = [];
    const add = (module, name, extra = {}, body = () => {}) =>
        registry.register({
            module,
            name,
            file: "fixture",
            ...extra,
            fn: async () => {
                started.push(module + "/" + name);
                await body();
            },
        });
    return { registry, started, add };
}

async function serialNeighbours() {
    const serial = "exclusive fixture";
    for (const [concurrency, phased, first, beforeReader] of [
        [4, true, [], 4],
        [6, true, [], 4],
        [3, true, [], 1],
        [4, true, ["s/1"], 1],
        [4, false, [], 1],
    ]) {
        const { registry, started, add } = harness();
        let active = 0;
        const alone = async () => {
            assert.equal(++active, 1);
            await new Promise((resolve) => setImmediate(resolve));
            assert.equal(--active, 0);
        };
        for (const name of ["1", "2", "3", "4", "5"]) add("s", name, { serial }, alone);
        add("b", "reader", {}, alone);
        add("c", "writer", { serial }, alone);
        const options = { concurrency, first, phaseRunId: "neighbours" };
        if (phased) assert.deepEqual(await registry.run({ ...options, phase: "lead" }), []);
        const results = await registry.run({ ...options, phase: phased ? "middle" : undefined });
        assert.ok(
            results.every((r) => r.pass),
            JSON.stringify(results),
        );
        const order = ["s/1", "s/2", "s/3", "s/4", "s/5"];
        assert.deepEqual(keys(results), [...order, "b/reader", "c/writer"]);
        assert.deepEqual(started, [...order.slice(0, beforeReader), "b/reader", "c/writer", ...order.slice(beforeReader)]);
    }

    // Cancellation between neighbours still goes through the runner for every entry.
    const { registry, started, add } = harness();
    const controller = new AbortController();
    add("s", "1", { serial }, () => controller.abort(new Error("stop")));
    add("s", "2", { serial });
    add("s", "3", { serial });
    const options = { concurrency: 4, phaseRunId: "stop", signal: controller.signal };
    await registry.run({ ...options, phase: "lead" });
    const results = await registry.run({ ...options, phase: "middle" });
    assert.deepEqual(started, ["s/1"]);
    assert.deepEqual(keys(results.filter((r) => r.cancelled && r.skipped)), ["s/2", "s/3"]);
}

export default async function () {
    await serialNeighbours();
    const { registry, started, add } = harness();
    const isolated = "private fixture";
    for (const name of ["i1", "i2"]) add("whole", name, { isolated });
    add("mixed", "i1", { isolated });
    add("mixed", "s1");
    add("mixed", "i2", { isolated });
    add("mixed", "s2");
    add("mixed", "i3", { isolated });
    add("alone", "i1", { isolated });
    add("alone", "i2", { isolated, serial: "one test runs alone" });
    add("serial", "i1", { isolated });
    registry.serialModule("serial", "the module runs alone");
    // Every skip is a middle entry, and a skipped test does not split a module's isolated ones.
    add("skips", "i1", { isolated });
    add("skips", "bench", { benchmark: true });
    add("skips", "heavy", { isolated, heavy: "slow" });
    add("skips", "i2", { isolated, treeWide: true });
    // A `once` test is in one phase on its representative, and in none elsewhere: not even a skip. The one of another
    // thread does not make this module's later isolated test wait either.
    const elsewhere = ß.THREAD + "-not-this-thread";
    add("once", "i1", { isolated, once: ß.THREAD });
    add("once", "other", { once: elsewhere });
    add("once", "i2", { isolated, once: elsewhere });
    add("once", "i3", { isolated });
    add("once", "s1", { once: ß.THREAD });

    const expected = {
        lead: ["whole/i1", "whole/i2", "mixed/i1", "alone/i1", "skips/i1", "skips/i2", "once/i1", "once/i3"],
        middle: ["mixed/s1", "mixed/i2", "mixed/s2", "alone/i2", "serial/i1", "skips/bench", "skips/heavy", "once/s1"],
        tail: ["mixed/i3"],
    };
    const options = { skipHeavy: true, concurrency: 1 };
    const phased = [];
    for (const phase of registry.orderedPhases) {
        assert.deepEqual(keys(registry.plan({ ...options, phase })), expected[phase], "plan " + phase);
        const results = await registry.run({ ...options, phase, phaseRunId: "one" });
        assert.deepEqual(keys(results), expected[phase], phase);
        phased.push(...results);
    }
    const phasedOrder = started.splice(0);
    const whole = await registry.run(options);
    const verdicts = (results) => results.map((r) => r.test + " " + (r.skipped ? "skip " + r.reason : r.pass)).sort();
    assert.deepEqual(verdicts(phased), verdicts(whole), "the three phases are the unphased selection, each test once");
    const ofModule = (order, module) => order.filter((key) => key.startsWith(module + "/"));
    for (const module of ["whole", "mixed", "alone", "serial", "skips", "once"])
        assert.deepEqual(ofModule(phasedOrder, module), ofModule(started, module), "order inside " + module);

    // A phase of a run this registry does not know (a restarted thread) runs nothing and fails.
    started.length = 0;
    for (const bad of [{ phase: "middle", phaseRunId: "two" }, { phase: "tail" }, { phase: "lead" }]) {
        const results = await registry.run(bad);
        assert.deepEqual([keys(results), results[0].pass], [["(phase-run)"], false], JSON.stringify(bad));
    }
    assert.deepEqual(started, []);

    // Isolated A exceeds its deadline and settles in its grace: shared B of its module is a SKIP, phased or not.
    const late = harness();
    let wait = 120;
    late.add("m", "a", { isolated }, () => sleep(wait));
    late.add("m", "b");
    const run = (phase, phaseRunId, more = {}) => late.registry.run({ testDeadlineMs: 40, orphanGraceMs: 2000, phase, phaseRunId, ...more });
    const reason = async (pending) => (await pending).find((r) => r.test === "m/b").reason;
    assert.match(await reason(run()), /^not run: m\/a exceeded its 40ms deadline/);
    assert.equal((await run("lead", "x"))[0].timedOut, true);
    assert.match(await reason(run("middle", "x")), /^not run: m\/a exceeded its 40ms deadline/);

    // The next run's record is a new one, after a run that left a body behind and after a cancelled one: once the body
    // has settled, both tests run, without a quarantine entry.
    const clean = async (id) => {
        const results = [...(await run("lead", id)), ...(await run("middle", id)), ...(await run("tail", id))];
        assert.deepEqual([keys(results), results.every((r) => r.pass)], [["m/a", "m/b"], true], id + " " + JSON.stringify(results));
    };
    await run("lead", "left", { orphanGraceMs: 0 });
    assert.equal(late.registry.inFlight().length, 1, "the run left its body");
    await sleep(200);
    wait = 0;
    await clean("after a body");
    const controller = new AbortController();
    wait = 120;
    const cancelled = run("lead", "cancelled", { signal: controller.signal });
    controller.abort(new Error("test"));
    await cancelled;
    await sleep(200);
    wait = 0;
    await clean("after a cancellation");
}
