// @DOC Runner contract of the `external` marker: on an ephemeral instance an external test is a SKIP named `external: <need>` whatever the flags, everywhere else it runs; plan() agrees, and the default follows ß.EPHEMERAL_INSTANCE.
import assert from "node:assert/strict";

// An isolated registry, so the thread's own suite is untouched; `ephemeral` is passed explicitly because the
// instance kind of the thread running this test is fixed, and both kinds must be exercised here.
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
            },
        });
    return { registry, ran, add };
}

const summary = (results) => results.map((r) => r.test + (r.skipped ? " skip" : r.pass ? " pass" : " fail"));
const NEED = "fixture: an AI provider credential";

export default async function () {
    // A normal instance runs an external test like any other.
    {
        const { registry, ran, add } = harness();
        add("alpha", "local");
        add("alpha", "remote", { external: NEED });
        assert.deepEqual(
            summary(await registry.run({ ephemeral: false, concurrency: 1 })),
            ["alpha/local pass", "alpha/remote pass"],
            "off an ephemeral instance an external test runs",
        );
        assert.deepEqual(ran, ["alpha/local", "alpha/remote"]);
    }

    // An ephemeral instance reports it skipped with its need, and never runs it: a skip, not a pass or a failure.
    {
        const { registry, ran, add } = harness();
        add("alpha", "local");
        add("alpha", "remote", { external: NEED });
        const results = await registry.run({ ephemeral: true, concurrency: 1 });
        assert.deepEqual(summary(results), ["alpha/local pass", "alpha/remote skip"]);
        assert.equal(results[1].reason, "external: " + NEED, "the skip names what the test needs");
        assert.equal(results[1].pass, undefined, "a skip carries no verdict");
        assert.deepEqual(ran, ["alpha/local"], "the external test did not run");
    }

    // No flag makes it run on an ephemeral instance, so its reason outranks destructive, benchmark and heavy.
    {
        const { registry, ran, add } = harness();
        add("beta", "wipe", { external: NEED, destructive: true });
        add("beta", "bench", { external: NEED, benchmark: "fixture" });
        add("beta", "slow", { external: NEED, heavy: "fixture: 99 s" });
        const flags = { ephemeral: true, destructive: true, benchmarks: true, skipHeavy: true, concurrency: 1 };
        const results = await registry.run(flags);
        assert.deepEqual(
            results.map((r) => r.reason),
            Array(3).fill("external: " + NEED),
            "every external test is skipped for being external",
        );
        assert.deepEqual(ran, [], "the flags ran none of them");
        assert.deepEqual(
            registry.plan({ ...flags, ephemeral: false }).map((e) => e.test + (e.run ? " run" : " skip")),
            ["beta/wipe run", "beta/bench run", "beta/slow skip"],
            "off an ephemeral instance the other markers decide as before",
        );
    }

    // plan() holds what run() would; without the option both read the thread's own instance kind.
    {
        const { registry, ran, add } = harness();
        add("alpha", "remote", { external: NEED });
        assert.equal(registry.plan({ ephemeral: true })[0].reason, "external: " + NEED);
        assert.equal(registry.plan({ ephemeral: false })[0].run, true);
        const here = registry.plan({})[0];
        assert.equal(here.skipped === true, ß.EPHEMERAL_INSTANCE === true, "the default follows ß.EPHEMERAL_INSTANCE (" + ß.EPHEMERAL_INSTANCE + ")");
        assert.deepEqual(ran, [], "plan runs no test");
    }

    assert.ok(ß.selftest.features.includes("external"), "the runner names the marker among its features");
}
