// @DOC Real isolated registry: caller timeout cannot release the execution lease or admit overlapping fixtures.
import assert from "node:assert/strict";

export default async function () {
    const registry = ß.selftest.isolated();
    let release;
    let calls = 0;
    const gate = new Promise((resolve) => { release = resolve; });
    registry.register({ module: "fixture", name: "lease", fn: async () => { calls++; await gate; } });
    const first = registry.run();
    try {
        assert.equal(registry.running(), true);
        const busy = await registry.run({ filter: "different" });
        assert.equal(busy[0].test, "(suite-busy)");
        assert.equal(busy[0].pass, false);
        assert.equal(calls, 1);
    } finally { release(); await first; }
    assert.equal(registry.running(), false);
    assert.equal((await registry.run())[0].pass, true);
    assert.equal(calls, 2);
}
