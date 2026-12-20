#!/usr/bin/env node
// @DOC Offline test of the selftest observation: a test that runs another registry does not own the calls, the listeners and the handles of the inner tests, and has only their real leftover work.
/* global ß */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { boot, Fixtures, ids, observe, trackedRow } from "./test-selftest-observation-fixture.mjs";

const codes = (record, list) => record[list].map(({ code }) => code);
const targets = (record) => record.edges.map(({ target }) => target.replace(/^x-modules\//, ""));
const passed = ({ results }) =>
    assert.deepEqual(
        results.filter(({ pass }) => !pass),
        [],
    );
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const reads = (record) => record.reads.map(({ operation, membership }) => [operation, membership.unavailable ?? "known"]);
const ONE = "x-modules/m/run/one.mjs";
// With the key of the test around it, `logTest` is the same in both: only the frame tells them apart.
const KEYS = ["m/a", "inner/t"];

// Runs the bodies as the tests of a registry of their own.
async function inner(key, ...bodies) {
    const registry = ß.selftest.isolated();
    const [module, name] = key.split("/");
    bodies.forEach((fn, i) => registry.register({ module, name: name + (i || ""), file: "selftest/t.mjs", fn }));
    const results = await registry.run();
    assert.ok(results.length === bodies.length && results.every(({ pass }) => pass));
}
const outer = async (body) => {
    const run = await observe({ "m/a": body });
    passed(run);
    return { ...run, record: run.of["m/a"], calls: run.stream.unattributed };
};

async function calls() {
    for (const key of KEYS) {
        const { record, calls: lost } = await outer(async (self) => void (await inner(key, () => self.run.one()), await self.run.two()));
        assert.deepEqual([targets(record), codes(record, "gaps"), record.taints], [["m/run/two.mjs"], ["nested-run", "shared-process"], []], key);
        const [call] = lost;
        assert.deepEqual([call.code, call.kind, call.target, call.count, call.tests], ["nested-run", "run", ONE, 1, [{ id: record.id, count: 1 }]]);
    }
}

// Each way to register, with the emission of the same type.
function shared() {
    const [emitter, target] = [new EventEmitter(), new EventTarget()];
    const fire = { emitter: () => emitter.emit("job"), target: () => target.dispatchEvent(new Event("job")) };
    return [
        { name: "on", stays: true, register: (job) => emitter.on("job", job), emit: fire.emitter },
        { name: "once", stays: false, register: (job) => emitter.once("job", job), emit: fire.emitter },
        { name: "addEventListener", stays: true, register: (job) => target.addEventListener("job", job), emit: fire.target },
        { name: "addEventListener once", stays: false, register: (job) => target.addEventListener("job", job, { once: true }), emit: fire.target },
    ];
}

// The inner test registers, the test around it emits: while the inner one waits for that, or after it ended.
async function listeners() {
    for (const key of KEYS)
        for (const open of [true, false])
            for (let i = 0; i < shared().length; i++) {
                const { name, stays, register, emit } = shared()[i];
                const label = [name, key, open ? "open" : "ended"].join(", ");
                let [ran, context] = [0, null];
                const job = () => void (ran++, context.run.one());
                const { record, calls: lost } = await outer(async (self) => {
                    context = self;
                    const gate = Promise.withResolvers();
                    const ready = Promise.withResolvers();
                    const nested = inner(key, async () => void (register(job), ready.resolve(), open && (await gate.promise)));
                    await (open ? ready.promise : nested);
                    emit();
                    gate.resolve();
                    await nested;
                });
                assert.deepEqual([ran, targets(record)], [1, []], label);
                assert.deepEqual(codes(record, "gaps"), ["foreign-listener", "nested-run", "shared-process"], label);
                assert.deepEqual(
                    lost.map(({ code, target, count }) => [code, target, count]),
                    [["foreign-listener", ONE, 1]],
                    label,
                );
                assert.deepEqual(record.taints, stays ? [{ code: "outstanding-work", count: 1, open: { listener: 1 } }] : [], label);
                if (!stays) continue;
                const later = await observe({ "n/b": async () => void emit() });
                passed(later);
                assert.deepEqual([targets(later.of["n/b"]), codes(later.of["n/b"], "gaps"), ran], [[], ["foreign-listener", "shared-process"], 2], label + ", a later run");
            }
}

async function owners() {
    const [on] = shared();
    const gapsOf = async (body) => codes((await outer(body)).record, "gaps");
    // An inner test that emits its own listener reaches nobody else; one that emits that of another test does.
    assert.deepEqual(await gapsOf(() => inner("inner/t", async () => void new EventEmitter().on("e", () => {}).emit("e"))), ["nested-run", "shared-process"]);
    for (const body of [
        () =>
            inner(
                "inner/t",
                async () => void on.register(() => {}),
                async () => void (await sleep(5), on.emit()),
            ),
        async () => void (shared(), on.register(() => {}), await inner("inner/t", async () => void on.emit())),
    ])
        assert.deepEqual(await gapsOf(body), ["foreign-listener", "nested-run", "shared-process"]);

    // A registry that runs in no frame: its test owns its listener although no test is around it.
    const [alone] = shared();
    const gate = Promise.withResolvers();
    let context;
    const outside = gate.promise.then(() => inner("m/a", async () => void alone.register(() => void context.run.one())));
    const { record, calls: lost } = await outer(async (self) => void ((context = self), gate.resolve(), await outside, alone.emit()));
    assert.deepEqual([targets(record), codes(record, "gaps")], [[], ["foreign-listener", "shared-process"]]);
    assert.deepEqual(
        lost.map(({ code, target }) => [code, target]),
        [["foreign-listener", ONE]],
    );
}

// The runner of the inner registry leaves nothing. What an inner test leaves is work of the test around it, and no call of it.
async function leftovers() {
    const [timers, held] = [[], []];
    const idle = (self) => void timers.push(setTimeout(() => self.run.one(), 60000));
    for (const [name, body, taints] of [
        ["nothing", async () => {}, []],
        ["an awaited timer", () => sleep(2), []],
        ["an open timer", async (self) => idle(self), [["outstanding-work", { Timeout: 1 }]]],
        ["an open promise", async () => void held.push(new Promise(() => {})), [["outstanding-work", { PROMISE: 1 }]]],
        ["a timer after the end", async () => void setTimeout(() => {}, 10), [["late-work", undefined]]],
    ]) {
        const { record } = await outer((self) => inner("inner/t", () => body(self)));
        assert.deepEqual(
            record.taints.map(({ code, open }) => [code, open]),
            taints,
            name,
        );
        assert.deepEqual([codes(record, "gaps"), record.edges], [["nested-run", "shared-process"], []], name);
    }
    timers.forEach(clearTimeout);
    assert.equal(held.length, 1); // an unreachable promise can be collected before the observation closes

    // Callbacks of an ended inner test, while the test around it runs.
    const { record, calls: lost } = await outer(async (self) => {
        await inner("m/a", async () => {
            setTimeout(() => self.run.one(), 5);
            void sleep(5).then(() => self.run.one());
        });
        await sleep(20);
    });
    assert.deepEqual([record.edges, record.taints, lost.map(({ code, target, count }) => [code, target, count])], [[], [], [["nested-run", ONE, 2]]]);
}

// A cursor that one of the two made is a read of the test around it only, and what it saw is unknown.
async function handles() {
    for (const key of KEYS) {
        let cursor;
        const make = async () => void (cursor = Fixtures().find({}));
        const use = async () => void (await cursor.toArray());
        const theirs = await outer(async () => void (await inner(key, make), await use()));
        const own = await outer(async () => void (await make(), await inner(key, use)));
        for (const { record, calls: lost } of [theirs, own]) {
            assert.deepEqual([reads(record), record.taints], [[["find", "other-context"]], []], key);
            assert.deepEqual(
                lost.map(({ code, kind, target }) => [code, kind, target]),
                [["nested-run", "read", "format:tester/fixtures"]],
            );
        }
    }
}

// The fixtures of an inner test are none of the test around it, but a failed check of them taints that test.
async function fixtures() {
    const checked = async (stray) => {
        const tracker = ß.selftest.fixtures({ ids });
        tracker.marker(Fixtures, { tag: "stray" });
        await trackedRow(tracker, "inner");
        if (stray) await Fixtures().insertOne({ _id: "stray", tag: "stray" });
        assert.equal((await tracker.verify()).length, stray ? 1 : 0);
        await Fixtures().deleteMany({});
    };
    for (const stray of [false, true]) {
        const { record } = await outer(() => inner("m/a", () => checked(stray)));
        assert.deepEqual([record.fixtures, record.reads, record.writes, codes(record, "taints")], [[], [], [], stray ? ["fixture-cleanup-failed"] : []]);
    }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selftest-observation-"));
try {
    await boot(tmp);
    for (const part of [calls, listeners, owners, leftovers, handles, fixtures]) await part();
    console.log("test-selftest-observation-nested OK");
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}
