#!/usr/bin/env node
// @DOC Offline test of the selftest observation: who owns a late callback, a database handle that another test made, a dropped collection and a failed fixture check, what a write and the end of a cursor leave open, and the list of the calls that nobody owns.
/* global ß */
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createNotifyFanout } from "../../@database-modules/database/include/notifyFanout.mjs";
import { adminOf, boot, collection, Fixtures, ids, newId, observe, SECRET, trackedRow, world } from "./test-selftest-observation-fixture.mjs";

const codes = (record, list) => record[list].map(({ code }) => code);
const passed = ({ results }) =>
    assert.deepEqual(
        results.filter(({ pass }) => !pass),
        [],
    );
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const reads = (record) => record.reads.map(({ resource, operation, membership }) => [resource, operation, membership.unavailable ?? "known"]);
const FIXTURES = "format:tester/fixtures";

// The settle time lets the callback end, so nothing is open any more when the observation closes.
async function lateCallback() {
    const run = await observe({ "m/a": async () => void setTimeout(() => {}, 5) }, { settleMs: 200 });
    assert.deepEqual([codes(run.of["m/a"], "taints"), run.of["m/a"].status], [["late-work"], "tainted"]);
    const awaited = await observe({ "m/a": () => sleep(5) });
    assert.deepEqual(awaited.of["m/a"].taints, []);
}

// Each way to use a cursor from before the run is a read of the test that uses it.
async function earlierHandles() {
    for (const [name, use] of [
        ["toArray", (cursor) => cursor.toArray()],
        ["hasNext", (cursor) => cursor.hasNext()],
        ["async iterator", async (cursor) => void (await cursor[Symbol.asyncIterator]().next())],
        ["a shaped cursor", (cursor) => cursor.sort({ _id: 1 }).limit(1).toArray()],
    ]) {
        const cursor = Fixtures().find({});
        const run = await observe({ "m/a": () => use(cursor) });
        passed(run);
        assert.deepEqual(reads(run.of["m/a"]), [[FIXTURES, "find", "other-context"]], name);
    }
    const unused = Fixtures().find({});
    assert.deepEqual((await observe({ "m/a": async () => void unused.sort({ _id: 1 }) })).of["m/a"].reads, []);

    const [bulk, pipeline, admin] = [Fixtures().initializeOrderedBulkOp(), Fixtures().aggregate([]), adminOf("tester")];
    const writing = await observe({
        "m/a": async () => {
            await bulk.execute();
            await pipeline.out("other").toArray();
            await admin.listDatabases();
        },
    });
    passed(writing);
    const { writes } = writing.of["m/a"];
    assert.deepEqual(
        writes.map(({ resource, operation }) => [resource, operation]),
        [
            [FIXTURES, "aggregate"],
            [FIXTURES, "initializeOrderedBulkOp"],
        ],
    );
    assert.deepEqual(reads(writing.of["m/a"]), [
        ["database:tester", "listDatabases", "operation"],
        [FIXTURES, "aggregate", "other-context"],
    ]);
}

// m/a makes the cursor, n/b uses it: both have the read, and neither says what it saw.
async function foreignHandles() {
    for (const [name, use] of [
        ["toArray", (cursor) => cursor.toArray()],
        ["hasNext", (cursor) => cursor.hasNext()],
    ]) {
        let cursor;
        const run = await observe({
            "m/a": async () => void ((cursor = Fixtures().find({})), await sleep(20)),
            "n/b": async () => void (await sleep(5), await use(cursor)),
        });
        passed(run);
        for (const key of ["m/a", "n/b"]) assert.deepEqual(reads(run.of[key]), [[FIXTURES, "find", "other-context"]], name + " " + key);
    }
    // A use that has no owner is not dropped: the open test gets the gap and the stream lists the call.
    const cursor = Fixtures().find({});
    const lost = await observe({ "m/a": () => ß.context.run({ logTest: null }, () => cursor.toArray()) });
    assert.deepEqual([lost.of["m/a"].reads, codes(lost.of["m/a"], "gaps")], [[], ["shared-process", "unattributed-calls"]]);
    assert.deepEqual(
        lost.stream.unattributed.map(({ code, kind, target, name }) => [code, kind, target, name]),
        [["unattributed-calls", "read", FIXTURES, "find"]],
    );
}

// The driver can open a pooled connection for the end of a cursor, which is no open work of the test.
async function endedCursors() {
    const leave = async (cursor, end) => {
        for await (const row of cursor) if (end(row)) break;
    };
    const fails = () => assert.fail("in the loop");
    for (const end of [(cursor) => cursor.close(), (cursor) => leave(cursor, () => true), (cursor) => assert.rejects(leave(cursor, fails))]) {
        await Fixtures().insertOne({ _id: newId(), tag: "row" });
        const run = await observe({ "m/a": () => end(Fixtures().find({})) });
        passed(run);
        assert.deepEqual(run.of["m/a"].taints, [], String(end));
        await Fixtures().deleteMany({});
    }
}

// Each write notifies the other threads through the real fan-out of the database module. A delivered or failed notification
// is done. One that waits for its thread is work that the test left.
async function notifications() {
    const status = { ready: "ready", failing: "ready", booting: "starting" };
    const delivered = [];
    const fanout = createNotifyFanout({
        status: (thread) => status[thread],
        readiness: () => null,
        readinessChange: () => new Promise(() => {}),
        requestReadiness() {},
        selfReady: async () => {},
        self: () => "worker",
        notice: () => {},
    });
    const write = (thread) => fanout.notify(thread, async () => void (delivered.push(thread), assert.notEqual(thread, "failing")), {});
    const run = await observe({ "m/a": async () => void (["ready", "failing", "ready", "failing"].forEach(write), await sleep(5)) });
    passed(run);
    assert.deepEqual([delivered.sort(), run.of["m/a"].taints], [["failing", "failing", "ready", "ready"], []]);
    const waiting = await observe({ "m/a": async () => void (write("booting"), await sleep(5)) });
    assert.equal(waiting.of["m/a"].taints.find(({ code }) => code === "outstanding-work").open.custom, 1);
}

// A failed check taints, also when the tracker holds only markers, the test catches the error, or the check itself throws.
async function fixtureChecks() {
    const stray = { _id: newId(), tag: "stray", secret: SECRET };
    await Fixtures().insertOne(stray);
    const marked = () => {
        const tracker = ß.selftest.fixtures({ ids });
        tracker.marker(Fixtures, { tag: "stray" });
        return tracker;
    };
    const cases = {
        "a stray row, only markers": async () => assert.equal((await marked().verify()).length, 1),
        "a caught conclude()": async () => assert.rejects(marked().conclude()),
        "a presweep that cannot delete": async () => {
            world.brokenDelete = true;
            await assert.rejects(marked().presweep()).finally(() => (world.brokenDelete = false));
        },
        "a marker that throws": async () => {
            const tracker = ß.selftest.fixtures({ ids });
            tracker.marker(Fixtures, () => Promise.reject(new Error("no marker")));
            await assert.rejects(tracker.presweep());
        },
    };
    for (const [name, body] of Object.entries(cases)) {
        const run = await observe({ "m/a": async () => void (await sleep(5), await body()), "n/b": () => sleep(40) });
        passed(run);
        assert.deepEqual([codes(run.of["m/a"], "taints"), run.of["m/a"].status], [["fixture-cleanup-failed"], "tainted"], name);
        assert.deepEqual(run.of["n/b"].taints, [], name + ": another open test did not run the check");
    }
    const untracked = await observe({
        "m/a": async () => {
            const tracker = ß.selftest.fixtures({ ids });
            const id = await trackedRow(tracker, "kept");
            tracker.untrack(Fixtures, id);
            await tracker.conclude();
        },
    });
    passed(untracked);
    assert.deepEqual(codes(untracked.of["m/a"], "taints"), ["fixtures-not-verified"]);
    await Fixtures().deleteMany({});
    const swept = await observe({ "m/a": () => marked().presweep() });
    assert.deepEqual(swept.of["m/a"].taints, []);
}

// The list holds names that the output policy allows, and "unknown" for the others.
async function nobodysCalls() {
    const run = await observe({
        "m/a": (self) =>
            ß.context.run({ logTest: null }, async () => {
                for (let i = 0; i < 3; i++) await self.run.one();
                await collection(SECRET, SECRET)().findOne({ name: SECRET });
                assert.equal(ß.ModuleManager.getModuleExports(SECRET), undefined);
            }),
    });
    passed(run);
    assert.deepEqual(
        run.stream.unattributed.map(({ kind, target, count, tests }) => [kind, target, count, tests[0].count]),
        [
            ["exports", "unknown", 1, 1],
            ["read", "unknown", 1, 1],
            ["run", "x-modules/m/run/one.mjs", 3, 3],
        ],
    );
    assert.ok(!run.text.includes("SENTINEL"));
}

// ß.db().collection().drop() calls the driver itself. The real factory runs here, on a stand-in for the package `mongodb`.
async function droppedCollection() {
    const driver = `
        export class Collection { constructor(db, name) { this.dbName = db; this.collectionName = name; } async drop() { return true; } async findOne() { return null; } }
        export class Db { constructor(name) { this.databaseName = name; } collection(name) { return new Collection(this.databaseName, name); }
            listCollections() { return new AbstractCursor(); } }
        export class AbstractCursor { async toArray() { return [{ name: "fixtures" }]; } }
        export class MongoClient { async connect() {} async close() {} db(name) { return new Db(name); } }`;
    const hooks = registerHooks({
        resolve: (specifier, context, next) =>
            specifier === "mongodb" ? { url: "data:text/javascript," + encodeURIComponent(driver), shortCircuit: true } : next(specifier, context),
    });
    const closers = [];
    try {
        const socket = path.join(tmp, "mongod.sock");
        fs.writeFileSync(socket, "");
        fs.mkdirSync(path.join(tmp, "runtime/collection-write-pauses"), { recursive: true });
        Object.assign(ß, {
            RUNTIME_PATHS: { runtimePaths: () => ({ root: path.join(tmp, "runtime") }) },
            MONGODB_CONNECTION: { mongodbSocketPath: () => socket },
            shutdown: { register: (phase, name, close) => closers.push(close) },
            connectionURL: "mongodb://stand-in",
        });
        const file = path.resolve(import.meta.dirname, "../../@database-modules/db/ß.db.mjs");
        const db = await (await import(pathToFileURL(file).href)).default.call({ err: assert.fail, ntc: () => {} });
        const run = await observe({ "m/a": async () => assert.equal(await db("tester").collection("fixtures").drop(), true) });
        passed(run);
        assert.deepEqual(run.of["m/a"].writes, [{ resource: FIXTURES, operation: "drop", count: 1 }]);
        assert.ok(codes(run.of["m/a"], "gaps").includes("untracked-write"));
    } finally {
        for (const close of closers) await close();
        hooks.deregister();
    }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selftest-observation-"));
try {
    await boot(tmp);
    for (const part of [lateCallback, earlierHandles, foreignHandles, endedCursors, notifications, fixtureChecks, nobodysCalls, droppedCollection]) await part();
    console.log("test-selftest-observation-owners OK");
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}
