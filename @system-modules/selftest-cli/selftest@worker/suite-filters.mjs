// @DOC Runner contract for one request over a whole selection: several filters (substring or =exact) select their union, --skip-heavy reports heavy tests skipped with their reason, plan() lists without running, onResult streams each result, first starts the modules holding failed tests first, then the groups holding a heavy test.
import assert from "node:assert/strict";

const turn = () => new Promise((resolve) => setImmediate(resolve));

function harness() {
    const registry = ß.selftest.isolated();
    const ran = [];
    const add = (module, name, extra = {}) =>
        registry.register({
            module,
            name,
            file: "fixture",
            ...extra,
            fn: async () => {
                ran.push(module + "/" + name);
                await turn();
            },
        });
    return { registry, ran, add };
}

const summary = (results) => results.map((r) => r.test + (r.skipped ? " skip" : r.pass ? " pass" : " fail"));

export default async function () {
    // Union of filters, registration order kept; =key is exact (no `one-2`), a substring still selects a module.
    {
        const { registry, add } = harness();
        for (const [m, n] of [
            ["alpha", "one"],
            ["alpha", "one-2"],
            ["beta", "two"],
            ["gamma", "three"],
        ])
            add(m, n);
        assert.deepEqual(summary(await registry.run({ filter: ["beta/", "=alpha/one"], concurrency: 1 })), ["alpha/one pass", "beta/two pass"], "two filters select their union");
        assert.deepEqual(
            summary(await registry.run({ filter: "alpha/", concurrency: 1 })),
            ["alpha/one pass", "alpha/one-2 pass"],
            "a single string filter is the historical substring",
        );
        assert.equal((await registry.run({ filter: [], concurrency: 1 })).length, 4, "no filter selects every test");
    }

    // A heavy test runs by default (the boot run, tests.sh) and is a SKIP with its reason under skipHeavy.
    {
        const { registry, ran, add } = harness();
        add("alpha", "light");
        add("alpha", "slow", { heavy: "fixture: 99 s measured" });
        assert.deepEqual(summary(await registry.run({ concurrency: 1 })), ["alpha/light pass", "alpha/slow pass"], "without skipHeavy a heavy test runs");
        const skipped = await registry.run({ skipHeavy: true, concurrency: 1 });
        assert.equal(skipped[1].skipped, true);
        assert.match(skipped[1].reason, /^heavy; .*the full suite runs it: fixture: 99 s measured$/, "the skip names why and that the full suite runs it");
        assert.deepEqual(ran, ["alpha/light", "alpha/slow", "alpha/light"], "the skipped heavy test did not run");
    }

    // plan() holds what run() would, runs nothing, and takes no lease.
    {
        const { registry, ran, add } = harness();
        add("alpha", "one");
        add("alpha", "slow", { heavy: "fixture" });
        add("beta", "bench", { benchmark: "fixture" });
        const listed = registry.plan({ filter: ["alpha/", "beta/"], skipHeavy: true });
        assert.deepEqual(
            listed.map((e) => e.test + (e.run ? " run" : " skip")),
            ["alpha/one run", "alpha/slow skip", "beta/bench skip"],
        );
        assert.deepEqual(ran, [], "plan runs no test");
        assert.equal(registry.running(), false);
    }

    // onResult sees every entry once, skips included, before run() returns; a throwing sink changes nothing.
    {
        const { registry, add } = harness();
        add("alpha", "one");
        add("alpha", "slow", { heavy: "fixture" });
        const seen = [];
        await registry.run({ skipHeavy: true, onResult: (r) => seen.push(r.test), concurrency: 2 });
        assert.deepEqual([...seen].sort(), ["alpha/one", "alpha/slow"]);
        const throwing = () => {
            throw new Error("sink");
        };
        assert.deepEqual(summary(await registry.run({ onResult: throwing, concurrency: 2 })), ["alpha/one pass", "alpha/slow pass"], "a throwing sink leaves the results whole");
    }

    // first: the module holding a previously failed test starts before larger modules; inside it, order stays.
    {
        const { registry, ran, add } = harness();
        for (const n of ["1", "2", "3"]) add("big", n);
        add("small", "a");
        add("small", "b");
        await registry.run({ first: ["small/b"], concurrency: 1 });
        assert.equal(ran[0], "big/1", "concurrency 1 keeps registration order");
        ran.length = 0;
        await registry.run({ first: ["small/b"], concurrency: 2 });
        assert.equal(ran[0], "small/a", "the group holding a first key starts first");
        assert.ok(ran.indexOf("small/a") < ran.indexOf("small/b"), "the group's own order is kept");
    }

    // heavy: a group holding a heavy test starts after the first groups and before every other; whole groups only.
    {
        const { registry, ran, add } = harness();
        for (const n of ["i1", "i2", "i3"]) add("iso", n, { isolated: "fixture" });
        add("iso", "h", { isolated: "fixture", heavy: "fixture: 76 s measured" });
        await registry.run({ phase: "isolated", concurrency: 1 });
        assert.deepEqual(ran, ["iso/i1", "iso/i2", "iso/i3", "iso/h"], "concurrency 1 keeps registration order");
        ran.length = 0;
        const results = await registry.run({ phase: "isolated", concurrency: 2 });
        assert.equal(ran[0], "iso/h", "in the isolated phase the heavy test starts first: " + ran.join(","));
        assert.deepEqual(summary(results), ["iso/i1 pass", "iso/i2 pass", "iso/i3 pass", "iso/h pass"], "results keep registration order");
        ran.length = 0;
        assert.equal(summary(await registry.run({ phase: "isolated", concurrency: 2, skipHeavy: true })).at(-1), "iso/h skip", "--skip-heavy still skips it");
        assert.deepEqual(ran, ["iso/i1", "iso/i2", "iso/i3"], "the others run in registration order");
    }
    {
        const { registry, ran, add } = harness();
        for (const n of ["1", "2", "3"]) add("big", n);
        add("small", "a");
        add("small", "b", { heavy: "fixture: 76 s measured" });
        await registry.run({ concurrency: 2 });
        assert.equal(ran[0], "small/a", "the group holding a heavy test starts before a larger one");
        assert.ok(ran.indexOf("small/a") < ran.indexOf("small/b"), "the heavy group's own order is kept");
        ran.length = 0;
        await registry.run({ first: ["big/2"], concurrency: 2 });
        assert.equal(ran[0], "big/1", "a first key outranks heavy");
    }

    assert.ok(ß.selftest.features.includes("filters") && ß.selftest.features.includes("skip-heavy"), "the features stage-module-selftest.sh probes for");
}
