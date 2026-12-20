// @DOC Runner selection contract for `treeWide`: with includeTreeWide a declared guard runs although no filter names its module (alone when there is no filter), an undeclared twin does not, a heavy or `ownDriveOnly` guard (over the foreign-drive budget) stays out yet an ownDriveOnly one still runs where its module is selected and in the full suite; without it nothing changes. Also pins the guards that motivated it.
import assert from "node:assert/strict";

function harness() {
    const registry = ß.selftest.isolated();
    const add = (module, name, extra = {}) => registry.register({ module, name, file: "fixture", ...extra, fn: async () => {} });
    add("m", "own");
    add("g", "guard", { treeWide: "fixture: walks the whole tree" });
    add("g", "plain");
    add("h", "big-guard", { treeWide: "fixture: walks the whole tree", heavy: "fixture: 99 s measured" });
    add("c", "costly-guard", { treeWide: "fixture: walks the whole tree", ownDriveOnly: "fixture: 25 s measured, over the budget" });
    add("o", "elsewhere-guard", { treeWide: "fixture: walks the whole tree", once: ß.THREAD + "-not-this-thread" });
    return registry;
}

const keys = (results) => results.map((r) => r.test + (r.skipped ? " skip" : r.pass ? " pass" : " fail"));

export default async function () {
    const registry = harness();

    // The modules tier's request: a filter that names no guard's module still holds the declared guard, never its
    // undeclared neighbour, a heavy guard, a guard over the budget (ownDriveOnly) or another thread's once-guard.
    const drive = await registry.run({ filter: ["m/"], includeTreeWide: true, skipHeavy: true, concurrency: 1 });
    assert.deepEqual(keys(drive), ["m/own pass", "g/guard pass"], "the guard runs beside the filter, the guard over the budget does not");
    assert.deepEqual(keys(await registry.run({ filter: ["m/"], skipHeavy: true, concurrency: 1 })), ["m/own pass"], "without includeTreeWide the filter alone decides");

    // A heavy guard whose own module is selected is the usual heavy skip; without skipHeavy (the full suite) it runs.
    const heavy = await registry.run({ filter: ["h/"], includeTreeWide: true, skipHeavy: true, concurrency: 1 });
    assert.deepEqual(keys(heavy), ["g/guard pass", "h/big-guard skip"], "a selected heavy guard is reported skipped");
    assert.ok(keys(await registry.run({ concurrency: 1 })).includes("h/big-guard pass"), "the full suite runs the heavy guard");

    // A guard over the budget is no skip: the drive of its own module runs it, as does the full suite.
    const own = await registry.run({ filter: ["c/"], includeTreeWide: true, skipHeavy: true, concurrency: 1 });
    assert.deepEqual(keys(own), ["g/guard pass", "c/costly-guard pass"], "a selected ownDriveOnly guard runs in its own module's drive");
    assert.ok(keys(await registry.run({ concurrency: 1 })).includes("c/costly-guard pass"), "the full suite runs the ownDriveOnly guard");

    // No filter: only the guards under includeTreeWide (a root-only drive), everything without it (the boot run).
    assert.deepEqual(keys(await registry.run({ includeTreeWide: true, concurrency: 1 })), ["g/guard pass"], "no filter holds only the guards");
    assert.equal((await registry.run({ concurrency: 1 })).length, 5, "no filter without includeTreeWide holds all but the other thread's once-test");

    // plan() agrees with run().
    const planned = registry.plan({ filter: ["m/"], includeTreeWide: true, skipHeavy: true }).map((e) => e.test);
    assert.deepEqual(planned, ["m/own", "g/guard"], "plan lists what run holds");

    assert.ok(ß.selftest.features.includes("tree-wide"), "the feature stage-module-selftest.sh probes for");

    // An ownDriveOnly declaration only ever narrows a tree-wide guard.
    for (const [key, t] of ß.selftest.tests) if (t.ownDriveOnly) assert.equal(typeof t.treeWide, "string", key + " declares ownDriveOnly without treeWide");

    // rpc-target-exit's tree scan is its own cheap guard, so every drive keeps it while the forked protocol run does not.
    const scan = ß.selftest.tests.get("tester@dev/thread-exit-single-subscriber");
    if (scan !== undefined) assert.ok(typeof scan.treeWide === "string" && !scan.ownDriveOnly && !scan.heavy, "thread-exit-single-subscriber runs in every module drive");
    const protocol = ß.selftest.tests.get("tester@dev/rpc-target-exit");
    if (protocol !== undefined) assert.equal(protocol.treeWide, false, "rpc-target-exit walks no tree, so it is no tree-wide guard");

    // The guards a module drive missed (2026-11-17), and those judging what a change adds that the boot does not
    // refuse (module.md, "Guards that judge what a change adds"), keep their declaration.
    const everyDrive = ["database-share/replica-supportability-sweep", "vmfunctions/probe-nonexecution"];
    everyDrive.push("lint-footguns/fixture-lifecycle-policy", "namespace-scan/service-factory-acyclic", "tester@dev/hook-stub-scope", "tester@dev/project-root-marker");
    for (const key of everyDrive) {
        const t = ß.selftest.tests.get(key);
        if (t === undefined) continue; // an application that does not compose the module
        assert.equal(typeof t.treeWide, "string", key + " declares treeWide");
        assert.ok(t.heavy === false && t.ownDriveOnly === false, key + " stays cheap enough for every module drive");
    }
}
