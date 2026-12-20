#!/usr/bin/env node
// @DOC Offline test of the selftest observation: fixtures, failed cleanup, orphaned work and calls that belong to no test still taint or flag each test that can have made them.
/* global ß */
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { boot, Fixtures, ids, observe, trackedRow } from "./test-selftest-observation-fixture.mjs";

const codes = (record, list) => record[list].map(({ code }) => code);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const outside = AsyncLocalStorage.snapshot(); // runs a function in no frame and no context, as a pooled resource does
const rows = async () => (await Fixtures().find({}).toArray()).length;

async function inner(key, fn, options) {
    const registry = ß.selftest.isolated();
    const [module, name] = key.split("/");
    registry.register({ module, name, file: "selftest/t.mjs", fn });
    return await registry.run(options);
}

// Runs `work` in a place where its calls belong to no test. `owes`: the tests that it can concern. `bodies`: each test of the
// run. `base`: the taints that the place itself gives to `owes`.
const PLACES = {
    "nested, the same key": { owes: ["m/a"], bodies: (work) => ({ "m/a": () => inner("m/a", work), "n/b": () => sleep(30) }) },
    "nested, another key": { owes: ["m/a"], bodies: (work) => ({ "m/a": () => inner("inner/t", work), "n/b": () => sleep(30) }) },
    "a registry in a registry": { owes: ["m/a"], bodies: (work) => ({ "m/a": () => inner("inner/t", () => inner("m/a", work)), "n/b": () => sleep(30) }) },
    "no test in the context": { owes: ["m/a"], bodies: (work) => ({ "m/a": () => ß.context.run({ logTest: null }, work) }) },
    "no test in the context, two open": {
        owes: ["m/a", "n/b"],
        bodies: (work) => ({ "m/a": async () => void (await sleep(5), await ß.context.run({ logTest: null }, work)), "n/b": () => sleep(50) }),
    },
    "another test in the context": {
        owes: ["m/a", "n/b"],
        bodies: (work) => ({ "m/a": async () => void (await sleep(5), await ß.context.run({ logTest: "n/b" }, work)), "n/b": () => sleep(50) }),
    },
    "a listener of another test": {
        owes: ["m/a", "n/b"],
        bodies(work) {
            const emitter = new EventEmitter();
            let done;
            return { "m/a": async () => void emitter.once("job", () => (done = work())), "n/b": async () => void (await sleep(10), emitter.emit("job"), await done) };
        },
    },
    "a test that ended": { owes: ["m/a"], base: ["late-work"], bodies: (work) => ({ "m/a": async () => void setTimeout(work, 5) }) },
    "a test that ended, no frame": {
        owes: ["m/a"],
        base: ["late-work", "outstanding-work"],
        bodies: (work) => ({ "m/a": async () => void (held(), outside(() => setTimeout(() => ß.context.run({ logTest: "m/a" }, work), 5))) }),
    },
    "no test named, one open": { owes: ["m/a"], bodies: (work) => ({ "m/a": () => outside(work) }) },
    "no test named, none open": { owes: ["m/a"], base: ["outstanding-work"], bodies: (work) => ({ "m/a": async () => void (held(), outside(() => setTimeout(work, 5))) }) },
    "a frame of an earlier run": { owes: ["m/a"], bodies: (work) => ({ "m/a": () => earlier(work) }) },
};
const kept = [];
const held = () => void kept.push(new Promise(() => {})); // keeps the observation open for its whole settle time
let earlier;

// What the work does with its fixture: the taints that follow, and how many rows stay.
const OUTCOMES = {
    verified: {
        taints: [],
        left: 0,
        async work(tracker) {
            await trackedRow(tracker, "a");
            assert.deepEqual(await tracker.verify(), []);
        },
    },
    leaked: { taints: ["fixtures-not-verified"], left: 1, work: (tracker) => trackedRow(tracker, "a") },
    "failed verification": {
        taints: ["fixture-cleanup-failed"],
        left: 1,
        async work(tracker) {
            await Fixtures().insertOne({ _id: "stray", tag: "stray" });
            await trackedRow(tracker, "a");
            assert.equal((await tracker.verify()).length, 1);
        },
    },
    "failed verification, only markers": {
        taints: ["fixture-cleanup-failed"],
        left: 1,
        async work(tracker) {
            await Fixtures().insertOne({ _id: "stray", tag: "stray" });
            assert.equal((await tracker.verify()).length, 1);
        },
    },
    untracked: {
        taints: ["fixtures-not-verified"],
        left: 1,
        async work(tracker) {
            tracker.untrack(Fixtures, await trackedRow(tracker, "a"));
            assert.deepEqual(await tracker.verify(), []);
        },
    },
};

async function obligations() {
    await observe({ "m/a": async () => void (earlier = AsyncLocalStorage.snapshot()) });
    for (const [place, { owes, base = [], bodies }] of Object.entries(PLACES))
        for (const [outcome, { taints, left, work }] of Object.entries(OUTCOMES)) {
            const label = place + ", " + outcome;
            let finished = false;
            const run = await observe(
                bodies(async () => {
                    const tracker = ß.selftest.fixtures({ ids });
                    tracker.marker(Fixtures, { tag: "stray" });
                    await work(tracker);
                    finished = true;
                }),
                { settleMs: 200 },
            );
            assert.ok(finished && run.results.every(({ pass }) => pass), label);
            assert.equal(await rows(), left, label + ": rows that stay");
            await Fixtures().deleteMany({});
            for (const [key, record] of Object.entries(run.of)) {
                assert.deepEqual(codes(record, "taints"), owes.includes(key) ? [...base, ...taints].sort() : [], label + " " + key);
                assert.deepEqual([record.fixtures, record.reads, record.writes], [[], [], []], label + ": nothing of it belongs to " + key);
            }
            const { unattributed } = run.stream;
            assert.equal(
                unattributed.some(({ kind }) => kind === "fixture"),
                outcome !== "failed verification, only markers",
                label,
            );
            for (const { tests } of unattributed) assert.deepEqual(tests.map(({ id }) => id).sort(), owes.map((key) => run.of[key].id).sort(), label);
        }
}

// The check can also be made by another test or in another place than the one that tracked the fixture.
async function checkedElsewhere() {
    for (const [checked, taints] of [
        [true, []],
        [false, ["fixtures-not-verified"]],
    ]) {
        const run = await observe({
            "m/a": async () => {
                const tracker = ß.selftest.fixtures({ ids });
                await inner("inner/t", () => trackedRow(tracker, "a"));
                if (checked) await tracker.conclude();
            },
        });
        assert.deepEqual([codes(run.of["m/a"], "taints"), await rows()], [taints, checked ? 0 : 1]);
        await Fixtures().deleteMany({});
    }
    // A failed check concerns the test that tracked the fixture and the one that runs the check.
    const tracked = Promise.withResolvers();
    const failed = await observe({
        "m/a": async () => {
            const tracker = ß.selftest.fixtures({ ids });
            tracker.marker(Fixtures, { tag: "stray" });
            await trackedRow(tracker, "a");
            tracked.resolve(tracker);
        },
        "n/b": async () => {
            const tracker = await tracked.promise;
            await Fixtures().insertOne({ _id: "stray", tag: "stray" });
            assert.equal((await tracker.verify()).length, 1);
        },
    });
    assert.ok(failed.results.every(({ pass }) => pass));
    for (const key of ["m/a", "n/b"]) assert.deepEqual([key, codes(failed.of[key], "taints")], [key, ["fixture-cleanup-failed"]]);
    await Fixtures().deleteMany({});
}

// Work that is left, and calls after the last test.
async function orphans() {
    const gate = Promise.withResolvers();
    const run = await observe({ "m/a": async () => assert.equal((await inner("inner/t", () => gate.promise, { testDeadlineMs: 5, orphanGraceMs: 5 }))[0].timedOut, true) });
    gate.resolve();
    assert.deepEqual(codes(run.of["m/a"], "taints"), ["outstanding-work"], "a body of a nested registry that outlived its deadline");

    const late = await observe({ "m/a": async (self) => void (held(), outside(() => setTimeout(() => self.run.one(), 5))) }, { settleMs: 200 });
    assert.ok(codes(late.of["m/a"], "gaps").includes("unattributed-calls"));
    assert.deepEqual(
        late.stream.unattributed.map(({ target, tests }) => [target, tests.map(({ id }) => id)]),
        [["x-modules/m/run/one.mjs", [late.of["m/a"].id]]],
    );
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selftest-observation-"));
try {
    await boot(tmp);
    for (const part of [obligations, checkedElsewhere, orphans]) await part();
    console.log("test-selftest-observation-cleanup OK");
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}
