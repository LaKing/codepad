// @DOC Regression selftest for ß.selftest.inventory(): zero test body execution, duplicate key recording, and selection metadata parity.

export default async function runnerInventory() {
    if (!ß.selftest.features.includes("inventory")) throw new Error("ß.selftest.features must include 'inventory'");

    const reg = ß.selftest.isolated();
    let calls = 0;
    const body = async () => {
        calls++;
    };

    reg.register({ module: "alpha", name: "basic", file: "selftest/basic.mjs", fn: body });
    reg.register({ module: "alpha", name: "heavy-one", file: "selftest/heavy-one.mjs", fn: body, heavy: "60s" });
    reg.register({ module: "alpha", name: "bench-one", file: "selftest/bench-one.mjs", fn: body, benchmark: "perf" });
    reg.register({ module: "alpha", name: "once-other", file: "selftest@servers/once-other.mjs", fn: body, once: "__other_thread__" });

    // Duplicate registration must be recorded without throwing.
    await ß.selftest.captureErrors(async () => {
        reg.register({ module: "alpha", name: "basic", file: "selftest@worker/basic.mjs", fn: body });
    });

    const inv = reg.inventory({ skipHeavy: true, benchmarks: false });
    if (calls !== 0) throw new Error("inventory() must never invoke test bodies, saw " + calls);
    if (inv.duplicateKeys.length !== 1 || inv.duplicateKeys[0].key !== "alpha/basic") {
        throw new Error("expected 1 duplicate key for alpha/basic, got " + JSON.stringify(inv.duplicateKeys));
    }

    const byKey = new Map(inv.tests.map((t) => [t.key, t]));
    if (!byKey.get("alpha/basic")?.selected) throw new Error("alpha/basic must be selected");
    if (!byKey.get("alpha/heavy-one")?.skipped) throw new Error("alpha/heavy-one must be skipped under skipHeavy");
    if (!byKey.get("alpha/bench-one")?.skipped) throw new Error("alpha/bench-one must be skipped when benchmarks=false");
    if (byKey.get("alpha/once-other")?.selected) throw new Error("alpha/once-other must not be selected on non-representative thread");
}
