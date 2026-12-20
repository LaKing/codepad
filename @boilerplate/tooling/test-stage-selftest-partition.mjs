// @DOC Exercises both parts of a stage selftest on separate fixture instances, including incomplete lists and cancellation.
import assert from "node:assert/strict";
import { until } from "./test-stage-selftest-fixture.mjs";

function readPart({ out, code }, expected) {
    assert.equal(code, expected, out);
    assert.doesNotMatch(out, /^== .*selftest\.report$/m);
    const lines = out.trimEnd().split("\n");
    assert.match(lines.at(-3), /^== .*selftest\.partition$/);
    return { manifest: JSON.parse(lines.at(-2)), results: JSON.parse(lines.at(-1)) };
}

const fixtures = {
    worker: { tests: [{ key: "shared/all" }, { key: "work/heavy", serial: true }] },
    admin: { tests: [{ key: "shared/all" }, { key: "view/missing", skip: "no fixture" }] },
    fox: { tests: [{ key: "chat/response", isolated: true, fail: "expected failure" }] },
    task: { lifecycle: "task", tests: [{ key: "task/temp" }] },
};

export const partitionCases = {
    async partitions(make) {
        const inst = await make(fixtures);
        const other = await make(fixtures, "two");
        const a = inst.drive(["--all", "--partition=worker"]);
        const b = other.drive(["--all", "--partition=others"]);
        const worker = readPart(await a.done, 0);
        const rest = readPart(await b.done, 1);
        assert.deepEqual(worker.manifest.plan, rest.manifest.plan);
        assert.deepEqual(worker.manifest.plan.map((row) => row.thread).sort(), ["admin", "fox", "worker"]);
        assert.deepEqual([worker.manifest.version, worker.manifest.part, rest.manifest.part], [1, "worker", "others"]);
        assert.deepEqual(worker.results.map((e) => e.test).sort(), ["shared/all", "work/heavy"]);
        assert.deepEqual(rest.results.map((e) => e.test).sort(), ["chat/response", "shared/all", "view/missing"]);
        assert.equal(rest.results.find((e) => e.test === "view/missing").skipped, true);
        assert.match(rest.results.find((e) => e.test === "chat/response").error, /expected failure/);
        assert.ok(inst.spans().every((e) => e.thread === "worker"));
        assert.ok(other.spans().every((e) => ["admin", "fox"].includes(e.thread)));
        assert.deepEqual(inst.progressFiles(), []);
        assert.deepEqual(other.progressFiles(), []);
    },

    async invalidPartition(make) {
        const inst = await make({ worker: fixtures.worker, admin: { ...fixtures.admin, runner: "bare" } });
        for (const flags of [["--partition=others"], ["--all", "--partition=bad"], ["--all", "--partition=worker", "more"]]) {
            assert.equal((await inst.drive(flags).done).code, 2);
        }
        const part = readPart(await inst.drive(["--all", "--partition=worker"]).done, 1);
        assert.equal(part.manifest, null);
        assert.match(part.results[0].error, /no complete, unique test list for admin/);
        assert.equal(inst.spans().length, 0);
    },

    async cancelPartition(make) {
        const inst = await make({ worker: { tests: [{ key: "work/first", hold: true }, { key: "work/second" }] }, admin: fixtures.admin });
        const drive = inst.drive(["--all", "--partition=worker"]);
        await until("first body", () => inst.started("work/first"));
        drive.signal("SIGTERM", false);
        await inst.releaseCancelled(drive, "worker", "work/first");
        const part = readPart(await drive.done, 143);
        assert.ok(part.results.some((e) => e.test === "(cancelled)" && e.error));
        assert.ok(!inst.started("work/second"));
        assert.equal(inst.unfinished(), 0);
        assert.deepEqual(inst.progressFiles(), []);
    },
};
