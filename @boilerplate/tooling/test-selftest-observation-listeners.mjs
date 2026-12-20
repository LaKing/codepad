#!/usr/bin/env node
// @DOC Offline test of the selftest observation: listeners that two tests share, work in shared memory, unchanged listener behaviour, restored methods, and an observer that fails inside a listener method.
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { boot, observe } from "./test-selftest-observation-fixture.mjs";

const codes = (record, list) => record[list].map(({ code }) => code);
const targets = (record) => record.edges.map(({ target }) => target.replace(/^x-modules\//, ""));
const passed = ({ results }) =>
    assert.deepEqual(
        results.filter(({ pass }) => !pass),
        [],
    );
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const PATCHED = [
    ...["on", "addListener", "prependListener", "emit"].map((name) => [EventEmitter.prototype, name]),
    [EventEmitter, "init"],
    [EventTarget.prototype, "addEventListener"],
    [EventTarget.prototype, "dispatchEvent"],
];
const methods = () => PATCHED.map(([holder, name]) => Object.getOwnPropertyDescriptor(holder, name));
const NATIVE = methods();
const isRestored = () => assert.deepEqual(methods(), NATIVE);

// What the code around a listener can see: order, arguments, `this`, results, removal, once, errors and the unhandled `error`.
async function behaviour() {
    const seen = [];
    const emitter = new EventEmitter();
    const named = function (...args) {
        seen.push(["named", this === emitter, ...args]);
    };
    seen.push(emitter.on("e", named) === emitter, emitter.addListener("e", () => seen.push("second")) === emitter);
    emitter.prependListener("e", () => seen.push("first"));
    emitter.once("e", () => seen.push("once"));
    emitter.prependOnceListener("e", () => seen.push("first once"));
    seen.push(emitter.listeners("e").length, emitter.rawListeners("e").length, emitter.listeners("e").includes(named));
    seen.push(emitter.emit("e", 1, 2), emitter.emit("e", 3), emitter.emit("none"));
    seen.push(emitter.off("e", named).listenerCount("e"));
    emitter.on("throws", () => {
        throw new Error("from the listener");
    });
    for (const name of ["throws", "error"]) {
        try {
            emitter.emit(name, new Error("unhandled"));
        } catch (error) {
            seen.push(error.message);
        }
    }
    setImmediate(() => emitter.emit("later", "value"));
    seen.push(await once(emitter, "later"));
    const target = new EventTarget();
    const onTarget = (event) => seen.push([event.type, event.target === target]);
    target.addEventListener("t", onTarget);
    target.addEventListener("t", { handleEvent: (event) => seen.push(["object", event.type]) }, { once: true });
    seen.push(target.dispatchEvent(new Event("t")), target.dispatchEvent(new Event("t", { cancelable: true })));
    target.removeEventListener("t", onTarget);
    seen.push(target.dispatchEvent(new Event("t")));
    seen.push(EventEmitter.prototype.on.name, EventEmitter.prototype.emit.name, Object.keys(emitter).length);
    return JSON.stringify(seen);
}

async function unchanged() {
    const off = await behaviour();
    let on;
    passed(await observe({ "m/a": async () => void (on = await behaviour()) }));
    assert.equal(on, off);
    isRestored();
}

// Test m/a registers on a shared emitter, n/b emits. `open`: m/a is still running at that time.
async function shared(register, { open = false, emits = 1 } = {}) {
    const emitter = new EventEmitter();
    let ran = 0;
    const run = await observe({
        "m/a": async (self) => {
            register(emitter, () => void (ran++, self.run.one()));
            if (open) await sleep(40);
        },
        "n/b": async (self) => {
            await sleep(15);
            await self.run.other();
            for (let i = 0; i < emits; i++) emitter.emit("job");
        },
    });
    passed(run);
    return { ran, a: run.of["m/a"], b: run.of["n/b"] };
}

async function listeners() {
    const own = ["m/hooks/ping.m.mjs", "n/run/other.mjs"];
    for (const [name, register, options, left] of [
        ["on", (emitter, job) => emitter.on("job", job), {}, true],
        ["on, the owner still open", (emitter, job) => emitter.on("job", job), { open: true }, true],
        ["addListener", (emitter, job) => emitter.addListener("job", job), {}, true],
        ["prependListener", (emitter, job) => emitter.prependListener("job", job), {}, true],
        ["once", (emitter, job) => emitter.once("job", job), {}, false],
        ["prependOnceListener", (emitter, job) => emitter.prependOnceListener("job", job), {}, false],
    ]) {
        const { ran, a, b } = await shared(register, options);
        assert.equal(ran, 1, name);
        assert.deepEqual([targets(a), targets(b)], [[], own], name + ": the call of the listener belongs to nobody");
        for (const record of [a, b]) assert.ok(codes(record, "gaps").includes("foreign-listener") && record.status !== "complete", name);
        assert.deepEqual(a.taints, left ? [{ code: "outstanding-work", count: 1, open: { listener: 1 } }] : [], name);
        assert.deepEqual(b.taints, [], name);
    }
    const removed = await shared((emitter, job) => emitter.on("job", job).off("job", job));
    assert.deepEqual([removed.ran, codes(removed.a, "gaps"), codes(removed.b, "gaps"), removed.a.taints], [0, ["shared-process"], ["shared-process"], []]);

    // One function that both tests registered has two owners, so its calls have none.
    const emitter = new EventEmitter();
    let context;
    const job = () => void context.run.one();
    const twice = await observe({
        "m/a": async (self) => void ((context = self), emitter.on("job", job), await sleep(20)),
        "n/b": async () => void (await sleep(5), emitter.on("job", job), emitter.emit("job"), emitter.off("job", job).off("job", job)),
    });
    for (const key of ["m/a", "n/b"]) assert.deepEqual([targets(twice.of[key]), codes(twice.of[key], "gaps")], [[], ["foreign-listener", "shared-process"]]);

    // A listener that was there before the run is code that the emitting test uses.
    emitter.on("boot", () => void context.run.two());
    const boot = await observe({ "n/b": async () => void emitter.emit("boot") });
    assert.deepEqual([targets(boot.of["n/b"]), codes(boot.of["n/b"], "gaps")], [["m/run/two.mjs"], ["shared-process"]]);

    const controller = new AbortController();
    const signal = await observe({
        "m/a": async (self) => void (controller.signal.addEventListener("abort", () => void self.run.one()), await sleep(20)),
        "n/b": async () => void (await sleep(5), controller.abort()),
    });
    for (const key of ["m/a", "n/b"]) assert.deepEqual([targets(signal.of[key]), codes(signal.of[key], "gaps")], [[], ["foreign-listener", "shared-process"]]);
}

// A listener that a test of an earlier run left does not become code of the test that emits in a later one.
async function acrossRuns() {
    let context;
    const job = () => void context.run.one();
    const emitter = new EventEmitter();
    const target = new EventTarget();
    const fire = { emitter: () => emitter.emit("job"), target: () => target.dispatchEvent(new Event("job")) };
    for (const [name, register, emit] of [
        ["on", () => emitter.on("job", job), fire.emitter],
        ["once", () => emitter.once("job", job), fire.emitter],
        ["prependListener", () => emitter.prependListener("job", job), fire.emitter],
        ["addEventListener", () => target.addEventListener("job", job), fire.target],
    ]) {
        const first = await observe({ "m/a": async (self) => void ((context = self), register()) });
        assert.deepEqual(codes(first.of["m/a"], "taints"), ["outstanding-work"], name);
        for (const run of name === "once" ? [1] : [1, 2]) {
            const later = await observe({ "n/b": async () => void emit() });
            passed(later);
            assert.deepEqual([targets(later.of["n/b"]), codes(later.of["n/b"], "gaps")], [[], ["foreign-listener", "shared-process"]], name + ", later run " + run);
            const [call] = later.stream.unattributed;
            assert.deepEqual([call.code, call.target, call.tests], ["foreign-listener", "x-modules/m/run/one.mjs", [{ id: later.of["n/b"].id, count: 1 }]]);
        }
        emitter.off("job", job);
    }
    // The same function, registered again by the test that emits: it is the only owner now, so the call is its own.
    const own = await observe({ "n/b": async () => void (emitter.on("job", job), emitter.emit("job"), emitter.off("job", job)) });
    assert.deepEqual([targets(own.of["n/b"]), codes(own.of["n/b"], "gaps")], [["m/run/one.mjs"], ["shared-process"]]);
}

// No registration exists for these, so only `shared-process` tells that a record can hold the work of another test.
async function sharedMemory() {
    const jobs = [];
    const array = await observe({ "m/a": async (self) => void jobs.push(() => self.run.one()), "n/b": async () => void (await sleep(10), await jobs[0]()) });
    let batch = null;
    const join = (self) => (batch ??= sleep(10).then(() => self.run.two()));
    const promise = await observe({ "m/a": (self) => join(self), "n/b": (self) => join(self) });
    for (const { of } of [array, promise])
        for (const key of ["m/a", "n/b"]) {
            assert.equal(of[key].status, "partial");
            assert.ok(codes(of[key], "gaps").includes("shared-process"));
        }
    // The direct call is what n/b did itself; the batch ran as the work of the test that started it.
    assert.deepEqual([targets(array.of["m/a"]), targets(array.of["n/b"])], [[], ["m/run/one.mjs"]]);
    assert.equal([promise.of["m/a"], promise.of["n/b"]].filter((record) => targets(record).includes("m/run/two.mjs")).length, 1);
}

// Replaces a global that the observer needs inside `body`. The methods serve the whole thread, so nothing of this may reach a caller.
async function broken(name, body) {
    const native = globalThis[name];
    globalThis[name] = class {
        constructor() {
            throw new Error("the observer failed");
        }
    };
    try {
        return await body();
    } finally {
        globalThis[name] = native;
    }
}

async function failingObserver() {
    const emitter = new EventEmitter();
    let ran = 0;
    const run = await observe({
        "m/a": async () => {
            await sleep(5); // n/b is open too
            const registration = await broken("WeakRef", () => emitter.on("job", () => ran++));
            assert.equal(registration, emitter);
            assert.equal(emitter.listenerCount("job"), 1, "the original method ran once");
            await broken("Set", () => assert.equal(emitter.emit("job"), true));
            assert.equal(ran, 1, "the listener ran once");
        },
        "n/b": () => sleep(10),
    });
    passed(run);
    // Both methods failed once. Each record that was open has both errors.
    for (const key of ["m/a", "n/b"]) assert.equal(run.of[key].taints.find(({ code }) => code === "observer-error")?.count, 2, key);
    isRestored();
    emitter.emit("job");
    assert.equal(ran, 2);

    // Methods that other code replaced meanwhile stay: closing must not undo a change that is not its own.
    const { emit } = EventEmitter.prototype;
    let outer = 0;
    await observe({
        "m/a": async () => {
            const inner = EventEmitter.prototype.emit;
            EventEmitter.prototype.emit = function (...args) {
                outer++;
                return Reflect.apply(inner, this, args);
            };
        },
    });
    outer = 0;
    emitter.emit("job");
    assert.deepEqual([outer, ran], [1, 3], "the replaced method still works after the observation closed");
    Object.defineProperty(EventEmitter.prototype, "emit", { ...NATIVE[3], value: emit });
    isRestored();
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selftest-observation-"));
try {
    await boot(tmp);
    for (const part of [unchanged, listeners, acrossRuns, sharedMemory, failingObserver]) await part();
    isRestored();
    console.log("test-selftest-observation-listeners OK");
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}
