#!/usr/bin/env node
// @DOC Offline test of the selftest observation: attribution, late work, listeners, fixtures, failures of the observer itself and the privacy of the stream, through the real runner, loaders, context and database guard.
//
// Other cases: test-selftest-observation-alone.mjs (a process of its own), -listeners.mjs (listeners and shared memory),
// -owners.mjs (nested registries, late callbacks, database handles, fixture checks, calls of nobody).
/* global ß */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { AsyncResource } from "node:async_hooks";
import { isInstrumentationComplete, missingProof, unionObservations, UNOBSERVED } from "./selftest-observation.mjs";
import {
    allStreams,
    boot,
    CALL_SITE_LINE,
    clean,
    collection,
    FINGERPRINT,
    Fixtures,
    ids,
    newId,
    observe,
    SECRET,
    trackedRow,
    world,
} from "./test-selftest-observation-fixture.mjs";

const codes = (record, list) => record[list].map(({ code }) => code);
const targets = (record) => record.edges.map(({ target }) => target.replace(/^x-modules\//, ""));
const passed = ({ results }) =>
    assert.deepEqual(
        results.filter(({ pass }) => !pass),
        [],
    );
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const gate = () => Promise.withResolvers();

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selftest-observation-"));

async function attribution() {
    // Two tests of two modules, each inside the other: every call goes to its own test.
    const [first, second] = [gate(), gate()];
    const both = await observe({
        "m/a": async (self) => {
            await self.run.load({ next: "one" });
            first.resolve();
            await second.promise;
            await self.run.load();
        },
        "n/b": async (self) => {
            await first.promise;
            await self.run.other();
            second.resolve();
        },
    });
    passed(both);
    assert.deepEqual(targets(both.of["m/a"]), ["m/fun/pure.mjs", "m/run/load.mjs", "m/run/one.mjs"]);
    assert.deepEqual(targets(both.of["n/b"]), ["m/hooks/ping.m.mjs", "n/run/other.mjs"]);
    const load = both.of["m/a"].edges.find(({ target }) => target.endsWith("/load.mjs"));
    assert.equal(load.count, 2);
    // The bodies are in this file, which is no module file. The first call still has the test file on its stack, the second one
    // comes after an await and has not.
    assert.deepEqual(load.sites, ["unknown", "x-modules/m/selftest@worker/a.mjs:" + CALL_SITE_LINE]);
    assert.deepEqual(both.of["m/a"].edges.find(({ target }) => target.endsWith("/one.mjs")).sites, ["x-modules/m/run/load.mjs:3"]);
    assert.equal(both.of["n/b"].edges.find(({ kind }) => kind === "hook").name, "ping");
    for (const record of Object.values(both.of)) assert.deepEqual([record.status, codes(record, "gaps"), record.taints], ["partial", ["shared-process"], []]);

    // One test, two runs, another branch each time: only the union holds both.
    const one = await observe({ "m/a": (self) => self.run.load({ next: "one" }) });
    const two = await observe({ "m/a": (self) => self.run.load({ next: "two" }) });
    assert.ok(!targets(two.of["m/a"]).includes("m/run/one.mjs"));
    const [union] = unionObservations([one.of["m/a"], two.of["m/a"]]);
    assert.deepEqual([union.records, targets(union)], [2, ["m/run/load.mjs", "m/run/one.mjs", "m/run/two.mjs"]]);

    // The two carriers disagree; one is missing; another registry runs inside the test.
    const conflict = await observe({
        "m/a": async (self) => void (await sleep(5), await ß.context.run({ logTest: "n/b" }, () => self.run.one())),
        "n/b": () => sleep(20),
    });
    for (const key of ["m/a", "n/b"]) assert.deepEqual([targets(conflict.of[key]), codes(conflict.of[key], "gaps")], [[], ["context-conflict", "shared-process"]]);
    const unowned = await observe({ "m/a": (self) => ß.context.run({ logTest: null }, () => self.run.one()) });
    assert.deepEqual([targets(unowned.of["m/a"]), codes(unowned.of["m/a"], "gaps")], [[], ["shared-process", "unattributed-calls"]]);
    const nested = await observe({
        "m/a": async (self) => {
            const registry = ß.selftest.isolated();
            registry.register({ module: "inner", name: "t", file: "selftest/t.mjs", fn: () => self.run.one() });
            assert.equal((await registry.run())[0].pass, true);
        },
    });
    assert.deepEqual([targets(nested.of["m/a"]), codes(nested.of["m/a"], "gaps")], [[], ["nested-run", "shared-process"]]);
}

async function database() {
    const held = await observe({
        "m/a": async () => {
            const tracker = ß.selftest.fixtures({ ids });
            const row = await trackedRow(tracker, "a");
            await trackedRow(tracker, "b");
            await Fixtures().insertOne({ _id: newId(), tag: "a" }); // no fixture: only counted
            await Fixtures().find({ tag: "a" }).toArray();
            await Fixtures().find({ tag: SECRET }).toArray();
            await Fixtures().findOne({ _id: row });
            await Fixtures().find({}).limit(1).toArray();
            for await (const found of Fixtures().find({ tag: "b" })) assert.equal(found.tag, "b");
            assert.equal(await Fixtures().countDocuments({}), 3);
            assert.equal(await Fixtures().countDocuments({ tag: "z" }), 0);
            await collection("tester", "ledger_" + SECRET)().insertOne({ _id: newId() });
            await collection(SECRET, SECRET)().insertOne({ _id: newId() });
            await tracker.conclude();
        },
    });
    passed(held);
    const record = held.of["m/a"];
    const reads = record.reads.filter(({ resource }) => resource === "format:tester/fixtures").map(({ operation, membership }) => [operation, membership]);
    const [A, B] = ["tracked:tester/fixtures#1", "tracked:tester/fixtures#2"];
    for (const expected of [
        ["find", { present: [A], untracked: 1, absent: [B] }],
        ["find", { present: [], untracked: 0, absent: [A, B] }],
        ["find", { present: [A], untracked: 0, absent: null, unavailable: "full-window" }],
        ["find", { present: [B], untracked: 0, absent: [A] }],
        ["findOne", { present: [A], untracked: 0, absent: null, unavailable: "first-match-only" }],
        ["countDocuments", { present: null, absent: null, untracked: null, unavailable: "count-only" }],
        ["countDocuments", { present: [], untracked: 0, absent: [A, B] }],
    ])
        assert.ok(
            reads.some((read) => isSame(read, expected)),
            JSON.stringify(expected) + " is not in " + JSON.stringify(reads),
        );
    const [fixture] = record.fixtures;
    assert.deepEqual([fixture.id, fixture.origin, fixture.content], [A, { test: "m/a", ordinal: 1 }, "unversioned"]);
    assert.match(fixture.version.sourceSha256, /^[0-9a-f]{64}$/);
    assert.equal(fixture.version.format, FINGERPRINT);
    assert.deepEqual(
        record.resources.map(({ resource, fingerprint }) => [resource, fingerprint]),
        [
            ["contextual:tester/ledger#1", FINGERPRINT],
            ["format:tester/fixtures", FINGERPRINT],
            ["scratch:1", null],
        ],
    );
    assert.deepEqual([codes(record, "gaps"), record.taints], [["shared-process", "untracked-write"], []], "the driver's pooled handle is no open work of the test");
    await Fixtures().deleteMany({});
}
const isSame = (a, b) => {
    try {
        assert.deepEqual(a, b);
        return true;
    } catch {
        return false;
    }
};

async function failures() {
    const leaked = await observe({ "m/a": async () => void (await trackedRow(ß.selftest.fixtures({ ids }), "leak")) });
    assert.deepEqual(codes(leaked.of["m/a"], "taints"), ["fixtures-not-verified"]);
    world.brokenDelete = true;
    const uncleaned = await observe({ "m/a": (self) => clean(self) }).finally(() => (world.brokenDelete = false));
    assert.deepEqual(codes(uncleaned.of["m/a"], "taints"), ["fixture-cleanup-failed", "test-failed"]);
    await Fixtures().deleteMany({});
    const skipped = await observe({ "m/a": async () => ß.selftest.skip("not here") });
    assert.deepEqual(codes(skipped.of["m/a"], "taints"), ["skipped"]);

    // A body past its deadline that ends in the grace time calls as late work; one that never ends is an orphan.
    const late = await observe({ "m/a": async (self) => void (await sleep(60), await self.run.one()) }, { testDeadlineMs: 20, orphanGraceMs: 500 });
    assert.deepEqual([codes(late.of["m/a"], "taints"), targets(late.of["m/a"])], [["late-work", "timed-out"], []]);
    const release = gate();
    const ended = gate();
    const orphan = await observe({ "m/a": async (self) => void (await release.promise, await self.run.one(), ended.resolve()) }, { testDeadlineMs: 20, orphanGraceMs: 20 });
    assert.deepEqual(codes(orphan.of["m/a"], "taints"), ["orphaned", "outstanding-work", "timed-out"]);
    for (const { stream, of } of [leaked, uncleaned, skipped, late, orphan]) {
        assert.deepEqual([stream.final, of["m/a"].status, isInstrumentationComplete(of["m/a"])], [true, "tainted", false]);
        assert.ok(
            missingProof(of["m/a"], [...UNOBSERVED, "taint", "gap"]).some((entry) => entry.startsWith("taint:")),
            "no proof removes a taint",
        );
    }

    // Work that a test left runs inside the run, after the stream was written, and during a later run.
    const during = await observe({ "m/a": async (self) => void setTimeout(() => self.run.two(), 10), "n/b": () => sleep(40) });
    assert.deepEqual([codes(during.of["m/a"], "taints"), targets(during.of["m/a"]), targets(during.of["n/b"])], [["late-work"], [], []]);
    const fire = gate();
    const called = gate();
    const before = await observe({ "m/a": async (self) => void fire.promise.then(() => self.run.two()).then(called.resolve) });
    const kept = before.text;
    assert.deepEqual(codes(before.of["m/a"], "taints"), ["outstanding-work"]);
    const after = await observe({ "n/b": async () => void (fire.resolve(), await called.promise) });
    assert.deepEqual([targets(after.of["n/b"]), codes(after.of["n/b"], "gaps")], [[], ["shared-process", "unattributed-calls"]]);
    assert.equal(before.text, kept);
    release.resolve();
    await ended.promise; // after both streams, with no run open
}

async function refusals() {
    const run = (observeOptions) => ß.selftest.run({ filter: ["=m/a"], observe: observeOptions });
    const failure = async (observeOptions) => (await run(observeOptions)).find(({ test }) => test === "(observe)")?.error;
    world.bodies = {};
    assert.match(await failure({}), /onRecord/);
    assert.match(await failure({ onRecord() {}, settleMs: -1 }), /settleMs/);
    ß.PROD = true;
    assert.match(await failure({ onRecord() {} }), /production/);
    ß.PROD = false;
    const broken = await observe({ "m/a": async () => {} }, { onRecord: ({ line }) => assert.notEqual(line, "end") });
    assert.match(broken.results.at(-1).error, /could not be written/);
    assert.equal(ß.selftest.observer.active, null);
    world.bodies = {
        "m/a": async () => {
            const inner = ß.selftest.isolated();
            const [refused] = await inner.run({ observe: { onRecord() {} } });
            assert.match(refused.error, /another observation is open/);
        },
    };
    passed({ results: await run({ onRecord() {} }) });
    // Without the option the runner writes nothing and no seam has a target.
    world.bodies = { "m/a": async (self) => void (assert.equal(ß.selftest.observer.active, null), await self.run.load()) };
    passed({ results: await ß.selftest.run({ filter: ["=m/a"] }) });
}

async function privacy() {
    const script = path.join(tmp, SECRET + ".mjs");
    fs.writeFileSync(script, "export default (run) => run();\n");
    // This file is in no module, so the stream must not hold its name.
    const { default: foreign } = await import(pathToFileURL(script).href);
    let held; // without a reference the garbage collector ends the resource, and then it is no open work
    const secret = await observe({
        "m/a": async (self) => {
            await self.run.one({ name: SECRET });
            assert.equal(ß.ModuleManager.getModuleExports(SECRET), undefined);
            held = new AsyncResource(SECRET);
            await foreign(() => self.run.two());
            await Fixtures().findOne({ name: SECRET });
            throw new Error(SECRET);
        },
    });
    assert.deepEqual([...targets(secret.of["m/a"]), secret.of["m/a"].edges.at(-1).sites], ["unresolved:1", "m/run/one.mjs", "m/run/two.mjs", ["unknown"]]);
    assert.ok(missingProof(secret.of["m/a"]).includes("absent-target:exports:unresolved:1"));
    assert.deepEqual(secret.of["m/a"].taints.find(({ code }) => code === "outstanding-work").open, { custom: 1 }, held.constructor.name);
    assert.ok(secret.results[0].error.includes(SECRET) && allStreams().length > 10000);
    assert.ok(!allStreams().includes("SENTINEL"), "no stream holds a name, argument, filter, row or error text");
}

try {
    await boot(tmp);
    for (const part of [attribution, database, failures, refusals, privacy]) await part();
    console.log("test-selftest-observation-runtime OK");
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}
