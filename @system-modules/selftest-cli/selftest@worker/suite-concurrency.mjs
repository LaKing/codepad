// @DOC Runner scheduling contract: modules run side by side up to the concurrency, a module's tests in order, serial tests and modules alone, results in registration order.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// Its own declaration is the fixture for the loader leg below: the export must reach the registry.
export const serial = "pins the loader's serial wiring with its own declaration; it runs in milliseconds";

const turn = () => new Promise((resolve) => setImmediate(resolve));

// An isolated registry with instrumented tests: every body records start/end, the in-flight count
// and the routing key it sees, then yields a few event-loop turns so neighbours get to run.
function harness() {
    const registry = ß.selftest.isolated();
    const events = [];
    const state = { inFlight: 0, peak: 0, seen: [] };
    function add(module, name, extra = {}, body = async () => {}) {
        const key = module + "/" + name;
        registry.register({
            module,
            name,
            file: "fixture",
            ...extra,
            fn: async () => {
                const others = state.inFlight;
                state.inFlight++;
                state.peak = Math.max(state.peak, state.inFlight);
                events.push({ at: "start", key, others });
                try {
                    for (let i = 0; i < 3; i++) {
                        state.seen.push([key, ß.context().logTest]);
                        await turn();
                    }
                    await body({ key, state });
                } finally {
                    state.inFlight--;
                    events.push({ at: "end", key });
                }
            },
        });
    }
    const starts = () => events.filter((e) => e.at === "start").map((e) => e.key);
    // `key` ran with nothing beside it: nothing in flight at its start, and no other test started before it ended.
    function alone(key) {
        const s = events.findIndex((e) => e.at === "start" && e.key === key);
        const e = events.findIndex((x) => x.at === "end" && x.key === key);
        assert.equal(events[s].others, 0, key + " started while another test was running");
        assert.ok(events.slice(s + 1, e).every((x) => x.at !== "start"), key + " had a neighbour start while it ran");
    }
    return { registry, events, state, add, starts, alone };
}

export default async function () {
    // 1. Modules overlap up to the bound; a module's own tests stay in order; results keep registration order and shape.
    {
        const h = harness();
        for (const m of ["a", "b", "c"]) for (const n of ["1", "2"]) h.add(m, n);
        h.add("d", "fails", {}, async () => { throw new Error("own failure"); });
        const results = await h.registry.run({ concurrency: 2 });
        assert.equal(h.state.peak, 2, "two modules must run side by side, and never more than the concurrency");
        assert.deepEqual(results.map((r) => r.test), ["a/1", "a/2", "b/1", "b/2", "c/1", "c/2", "d/fails"]);
        for (const r of results.slice(0, 6)) assert.deepEqual(Object.keys(r), ["test", "pass", "ms"]);
        assert.deepEqual(Object.keys(results[6]), ["test", "pass", "error", "stack", "ms"]);
        assert.equal(results[6].error, "own failure", "a failure lands on its own test");
        for (const m of ["a", "b", "c"]) {
            const end1 = h.events.findIndex((e) => e.at === "end" && e.key === m + "/1");
            const start2 = h.events.findIndex((e) => e.at === "start" && e.key === m + "/2");
            assert.ok(end1 < start2, "module " + m + " ran its tests out of order or overlapping");
        }
        for (const [key, logTest] of h.state.seen) assert.equal(logTest, key, "a test saw another test's routing key");
    }

    // 2. A serial test waits for the running tests to drain and runs alone; so does a destructive one when run.
    {
        const h = harness();
        // a and c take two slots and overlap; b queues for the gate behind them, e behind b.
        h.add("a", "1");
        h.add("c", "1");
        h.add("b", "serial", { serial: "fixture reason" });
        h.add("e", "destructive", { destructive: true });
        const results = await h.registry.run({ concurrency: 3, destructive: true });
        assert.ok(results.every((r) => r.pass === true));
        h.alone("b/serial");
        h.alone("e/destructive");
        assert.ok(h.state.peak >= 2, "the non-serial tests must still overlap");
        const skipped = await h.registry.run({ concurrency: 3 });
        assert.deepEqual(skipped[3], { test: "e/destructive", skipped: true, reason: "destructive; runs only with --destructive", ms: 0 });
    }

    // 3. A serial module runs as one exclusive block: no other test starts between its first start and last end.
    {
        const h = harness();
        h.add("x", "1");
        h.add("s", "1");
        h.add("s", "2");
        h.add("y", "1");
        h.registry.serialModule("s", "fixture reason");
        await h.registry.run({ concurrency: 3 });
        const first = h.events.findIndex((e) => e.at === "start" && e.key === "s/1");
        const last = h.events.findIndex((e) => e.at === "end" && e.key === "s/2");
        assert.equal(h.events[first].others, 0, "the serial module started beside another test");
        assert.deepEqual(h.events.slice(first, last + 1).map((e) => e.at + " " + e.key), ["start s/1", "end s/1", "start s/2", "end s/2"]);
    }

    // 4. Concurrency 1 is the plain sequential run, in registration order.
    {
        const h = harness();
        h.add("a", "1");
        h.add("b", "1");
        h.add("a", "2");
        await h.registry.run({ concurrency: 1 });
        assert.equal(h.state.peak, 1);
        assert.deepEqual(h.starts(), ["a/1", "b/1", "a/2"]);
    }

    // 5. A test that throws a non-Error (null, an object whose `message` throws) while another module's test
    //    is in flight becomes its own FAIL; the lease stays held until the pending test settles, so a serial
    //    run asked for meanwhile is refused instead of overlapping the leftover work.
    {
        const registry = ß.selftest.isolated();
        let release;
        const gate = new Promise((resolve) => { release = resolve; });
        let thrown = 0;
        let pendingActive = false;
        let serialOverlap = false;
        const hostile = { get message() { throw new Error("hostile message getter"); } };
        registry.register({ module: "p", name: "pending", file: "fixture", fn: async () => { pendingActive = true; await gate; pendingActive = false; } });
        registry.register({ module: "n", name: "null", file: "fixture", fn: async () => { thrown++; throw null; } });
        registry.register({ module: "h", name: "hostile", file: "fixture", fn: async () => { thrown++; throw hostile; } });
        registry.register({ module: "s", name: "serial", file: "fixture", serial: "fixture reason", fn: async () => { serialOverlap = pendingActive; } });
        // Three workers take p, n and h; s queues behind them and, being serial, waits for p to settle.
        const first = registry.run({ concurrency: 3 });
        for (let i = 0; i < 20 && thrown < 2; i++) await turn();
        for (let i = 0; i < 5; i++) await turn();
        assert.equal(thrown, 2, "both throwing tests ran while the pending one was in flight");
        assert.equal(pendingActive, true);
        assert.equal(registry.running(), true, "the lease must stay held while a test is still in flight");
        const busy = await registry.run({ filter: "s/serial", concurrency: 3 });
        assert.equal(busy[0].test, "(suite-busy)", "a second run must be refused while leftover work runs");
        release();
        const results = await first;
        assert.equal(registry.running(), false);
        assert.deepEqual(results.map((r) => r.test), ["p/pending", "n/null", "h/hostile", "s/serial"]);
        assert.equal(results[0].pass, true);
        assert.deepEqual(Object.keys(results[1]), ["test", "pass", "error", "stack", "ms"]);
        assert.equal(results[1].pass, false);
        assert.equal(results[1].error, "null");
        assert.equal(results[2].pass, false);
        assert.equal(typeof results[2].error, "string");
        assert.equal(results[3].pass, true);
        assert.equal(serialOverlap, false, "the serial test ran beside the pending one");
        const after = await registry.run({ filter: "s/serial", concurrency: 3 });
        assert.equal(after[0].pass, true);
        assert.equal(serialOverlap, false);
    }

    // 6. Values whose formatting itself throws: a `message` whose toString throws, throwing `message` and
    //    Symbol.toStringTag getters, a revoked Proxy. Each is its own FAIL, the next test of its module still
    //    runs, the run resolves, and the lease is held until the gated test of another module settles.
    for (const concurrency of [1, 3]) {
        const registry = ß.selftest.isolated();
        let release;
        const gate = new Promise((resolve) => { release = resolve; });
        const ran = new Set();
        const { proxy, revoke } = Proxy.revocable({}, {});
        revoke();
        const hostile = {
            coerce: { message: { toString() { throw new Error("coercion failed"); } } },
            tag: Object.defineProperties({}, {
                message: { get() { throw new Error("message failed"); } },
                [Symbol.toStringTag]: { get() { throw new Error("tag failed"); } },
            }),
            revoked: proxy,
        };
        registry.register({ module: "g", name: "gated", file: "fixture", fn: async () => { await gate; ran.add("g/gated"); } });
        for (const [name, value] of Object.entries(hostile)) {
            registry.register({ module: name, name: "throws", file: "fixture", fn: async () => { throw value; } });
            registry.register({ module: name, name: "after", file: "fixture", fn: async () => { ran.add(name + "/after"); } });
        }
        const pending = registry.run({ concurrency });
        if (concurrency > 1) {
            for (let i = 0; i < 20 && ran.size < 3; i++) await turn();
            assert.equal(ran.size, 3, "every hostile module's next test must run while the gated test is in flight");
            assert.equal(registry.running(), true, "the lease must stay held while the gated test is in flight");
        }
        release();
        const results = await pending;
        assert.equal(registry.running(), false);
        assert.equal(ran.size, 4);
        for (const name of Object.keys(hostile)) {
            const failed = results.find((r) => r.test === name + "/throws");
            assert.deepEqual(Object.keys(failed), ["test", "pass", "error", "stack", "ms"], name);
            assert.equal(failed.pass, false, name);
            assert.equal(typeof failed.error, "string", name);
            assert.equal(typeof failed.stack, "string", name);
            assert.equal(results.find((r) => r.test === name + "/after").pass, true, name + "/after must still pass");
        }
    }

    // 7. The loader wired the declarations into this thread's registry: this file's own export, and every
    //    module-root selftest.json of a module with tests here.
    assert.equal(ß.selftest.tests.get("selftest-cli/suite-concurrency")?.serial, serial);
    const modules = new Set([...ß.selftest.tests.values()].map((t) => t.module));
    for (const module of modules) {
        const { repository, collection } = ß.ModuleManager.getModuleContext(module) || {};
        if (!repository) continue;
        const file = path.join(repository, collection, module, "selftest.json");
        if (!fs.existsSync(file)) continue;
        const declared = JSON.parse(fs.readFileSync(file, "utf8")).serial;
        assert.equal(ß.selftest.serialModules.get(module), String(declared).trim(), module + "/selftest.json did not reach the registry");
    }
}
