// @DOC One open selftest observation: gives each call, read and asynchronous resource to the test that made it, or flags it
//
// Two carriers name the running test: the frame of this file's own storage, entered by the runner for the test body only, and
// `logTest` on ß.context. Decision: a call belongs to a test only when both agree. One carrier alone can be wrong: a pooled
// connection keeps the frame of the test that opened it, and code that enters a context by hand keeps or loses `logTest`.
// What has no certain owner is never guessed: the tests that can have made it get a gap (observationRecord.mjs, GAPS).
//
// Every function that a seam calls is guarded: an error here never reaches the framework code that holds the seam. Each record
// that is not sealed gets the taint `observer-error` instead.
/* global ß */
import { AsyncLocalStorage, createHook } from "node:async_hooks";
import { countCall, countUnattributed } from "./observationCalls.mjs";
import { installListeners, testsOf } from "./observationListeners.mjs";
import { createReads, newData } from "./observationReads.mjs";
import { externalGap, resourceType } from "./observedInputs.mjs";

// One storage for the process: a frame of an earlier observation must be recognised as such.
const frames = new AsyncLocalStorage();
// Work of shared infrastructure, for example a driver call: no resource that it creates belongs to the test that asked.
const BOUNDARY = Object.freeze({ tests: [] });

export function createAccount({ id, describe }) {
    const tests = [];
    const open = new Set();
    const byKey = new Map();
    const resources = new Map(); // async id → frame
    const unattributed = new Map(); // the calls that belong to nobody

    const count = (map, code) => map.set(code, (map.get(code) ?? 0) + 1);
    const gap = (test, code) => test.sealed || count(test.gaps, code);
    const taint = (test, code) => test.sealed || count(test.taints, code);
    const fault = () => tests.forEach((test) => taint(test, "observer-error"));
    const guarded =
        (fn) =>
        (...args) => {
            try {
                return fn(...args);
            } catch {
                fault();
                return undefined;
            }
        };
    const reads = createReads(describe, { gap, taint });

    function contextTest() {
        const key = ß.context()?.logTest;
        return typeof key === "string" && key !== "" ? key : null;
    }
    // Whose work runs now: { test, tests: [test] } when that is certain, else { test: null, code, tests } with each test that it
    // can concern. The order of the rules is a part of the contract: @boilerplate/documentation/selftest-observation.md,
    // "Attribution". `late`: the one carrier that is left names a test that ended.
    function whose() {
        const frame = frames.getStore();
        const key = contextTest();
        const named = key === null ? undefined : byKey.get(key);
        const own = frame?.tests[0];
        const nobody = (code, tests) => ({ test: null, code, tests: [...new Set(tests)].filter((test) => test && !test.sealed) });
        // The tests that are open carry what names no test. When none is open, it can be late work of each one that ended.
        const unnamed = (...more) => nobody("unattributed-calls", [...(open.size > 0 ? open : tests), ...more]);
        if (frame?.account !== undefined && frame.account !== account) return unnamed(named);
        if (frame?.foreign) return frame.tests.some((test) => !test.sealed) ? nobody(frame.foreign, frame.tests) : unnamed(named);
        if (own === undefined || key === null) return { ...unnamed(own, named), late: named?.ended ? named : undefined };
        if (own.key !== key) return nobody("context-conflict", [own, named]);
        return own.ended ? nobody("late-work", [own]) : { test: own, tests: [own] };
    }
    // The test that the current `call` belongs to, or null: then each test that it can concern gets the code, and the stream
    // lists the call itself.
    function locate(call) {
        const { test, code, tests: flagged, late } = whose();
        if (test !== null) return test;
        for (const possible of flagged) (code === "late-work" ? taint : gap)(possible, code);
        if (late !== undefined) taint(late, "late-work");
        countUnattributed(unattributed, code, call, flagged);
        return null;
    }

    function edge(kind, target, more = {}) {
        const call = { kind, target, ...more };
        const test = locate(call);
        if (test !== null && !countCall(test.edges, call)) taint(test, "edge-limit");
        return test;
    }
    const databaseCall = (kind, { database, collection, operation }) => ({ kind, target: reads.nameOf(database, collection), name: operation });
    // The tests of the current frame, without those of another observation.
    function current() {
        const frame = frames.getStore();
        return frame !== undefined && frame.account === account ? frame.tests : [];
    }
    // The tests that must answer for the fixtures of `tracker`, see track().
    const holders = (tracker) => tests.filter((test) => !test.sealed && test.data.trackers.has(tracker));
    // Who failed to check them: the holders and the test that runs now. A tracker that only has markers has no holder.
    const concerned = (tracker) => new Set(holders(tracker).length > 0 ? [...holders(tracker), ...current()] : whose().tests);
    const fileOf = ({ collection, module, loader, file }) => [collection, module, loader, file].join("/");

    // What the seams call. A resource is the { collection, module, loader, file } that a loader's wrapper already holds.
    const seams = {
        call: (kind, resource) => void edge(kind, fileOf(resource)),
        // Every handler of one hook call, at its start: the caller is on the stack only then.
        hooks(handlers) {
            for (const fn of handlers) {
                const resource = fn.Hook?.();
                if (resource) edge("hook", fileOf(resource), { name: resource.file.split(/[.@]/)[0] });
                else edge("hook", "unregistered-handler");
            }
        },
        remote(resource, thread) {
            const test = edge("rpc", fileOf(resource), { thread });
            if (test) gap(test, "cross-thread");
        },
        message() {
            const test = locate({ kind: "message", target: "unknown" });
            if (test) gap(test, "cross-thread");
        },
        // A lookup by name in the module manager. A name that resolves to nothing can be any text, so it gets a number.
        lookup(kind, name, context) {
            if (context) return void edge(kind, context.collection + "/" + context.module);
            const test = locate({ kind, target: "unknown" });
            if (test === null) return;
            if (!test.unresolved.has(name)) test.unresolved.set(name, "unresolved:" + (test.unresolved.size + 1));
            edge(kind, test.unresolved.get(name));
        },
        // The test that makes this database call, or null; `kind`: read or write. The caller then counts it with read() or write().
        operator: (kind, use) => locate(databaseCall(kind, use)),
        read: (test, use) => reads.read(test, use),
        write: (test, use) => reads.write(test, use),
        track(tracker, Collection, fixtureId) {
            const use = { database: Collection.database?.() ?? "", collection: Collection.collection(), operation: "track" };
            // The fixture belongs to a test only when the call does. The check of its removal is owed by each test that can have
            // made it: else a row that an unattributed call left would be in no record.
            for (const possible of whose().tests) reads.owe(possible, tracker);
            const test = locate(databaseCall("fixture", use));
            if (test) reads.track(test, use.database, use.collection, fixtureId);
        },
        // The tracker finished its deletes and absence checks, or let go of a fixture without them.
        verified: (tracker) => holders(tracker).forEach((test) => reads.verified(test, tracker)),
        released: (tracker) => concerned(tracker).forEach((test) => taint(test, "fixtures-not-verified")),
        uncleaned: (tracker) => concerned(tracker).forEach((test) => taint(test, "fixture-cleanup-failed")),
    };

    const hook = createHook({
        init: guarded((asyncId, type) => {
            const frame = frames.getStore();
            if (frame === undefined || frame === BOUNDARY || frame.account !== account) return;
            resources.set(asyncId, frame);
            const external = externalGap(type);
            for (const test of frame.tests) {
                if (test.sealed) continue; // a listener of an earlier run is in this mixed frame
                test.open.set(asyncId, type);
                if (external !== undefined) gap(test, external);
            }
        }),
        // A callback of a test that ended is late work, also when it calls no seam: the settle time would hide it else. That of a
        // mixed frame can be work of either test.
        before: guarded((asyncId) => {
            const frame = resources.get(asyncId);
            if (frame === undefined || frame.foreign === "foreign-listener") return;
            for (const test of frame.tests) if (test.ended) taint(test, "late-work");
        }),
        promiseResolve: guarded(release),
        destroy: guarded(release),
    });
    function release(asyncId) {
        const frame = resources.get(asyncId);
        if (frame === undefined) return;
        resources.delete(asyncId);
        for (const test of frame.tests) test.open.delete(asyncId);
    }

    const account = {
        id,
        tests,
        ...Object.fromEntries(Object.entries(seams).map(([name, fn]) => [name, guarded(fn)])),
        guarded,
        fault,
        unattributed,
        boundary: (fn) => frames.run(BOUNDARY, fn),
        // Runs the body of another registry. Its test can have the same key as the one around it, so the key cannot tell them
        // apart: the frame does, and it makes the body the owner of its listeners, also when no test is around it. What the body
        // does belongs to nobody, and its open work stays that of the test around it.
        nest(fn) {
            const around = current();
            for (const test of around) gap(test, "nested-run");
            return frames.run({ account, foreign: "nested-run", tests: around, owners: [{ within: around }] }, fn);
        },
        // The runner opens a record before the body and finishes it with the result entry of the test.
        begin(key, { module, file }, earlier) {
            const collection = ß.ModuleManager?.getModuleContext(module)?.collection;
            const test = { id: id + "/" + (tests.length + 1), key, module, file, earlier, data: newData() };
            test.source = collection === undefined ? null : collection + "/" + module + "/" + file;
            Object.assign(test, { edges: new Map(), gaps: new Map(), taints: new Map(), open: new Map(), unresolved: new Map(), left: new Map(), registrations: [] });
            Object.assign(test, { ended: false, settled: false, sealed: false, frame: { account, tests: [test] } });
            tests.push(test);
            open.add(test);
            byKey.set(key, test);
            return test;
        },
        async run(test, fn) {
            try {
                return await frames.run(test.frame, fn);
            } finally {
                test.settled = true;
            }
        },
        finish(test, entry) {
            if (entry.timedOut) taint(test, "timed-out");
            else if (entry.pass === false) taint(test, "test-failed");
            if (entry.skipped) taint(test, "skipped");
            test.ended = true;
            open.delete(test);
        },
        // Waits until no test has open work, at most `ms`.
        async settle(ms) {
            const until = Date.now() + ms;
            while (tests.some((test) => test.open.size > 0) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 5));
        },
        // Decides what is left. After it no record changes. `bodies`: how many test bodies this process has started.
        seal(bodies) {
            for (const test of tests) {
                for (const type of test.open.values()) count(test.left, resourceType(type));
                const listeners = guarded(() => account.listeners.left(test))() ?? 0;
                if (listeners > 0) test.left.set("listener", listeners);
                if (test.left.size > 0) taint(test, "outstanding-work");
                if (!test.settled) taint(test, "orphaned");
                reads.close(test);
                test.process = { earlier: test.earlier, during: bodies - test.earlier - 1 };
                const others = test.process.earlier + test.process.during;
                if (others > 0) test.gaps.set("shared-process", others);
                test.sealed = true;
            }
        },
        stop() {
            hook.disable();
            account.listeners.restore();
        },
        data: (test) => reads.output(test),
    };
    account.listeners = installListeners({
        // The owners of the current frame, also those of an earlier observation: their listeners are foreign to every later test.
        owners: () => frames.getStore()?.owners ?? frames.getStore()?.tests ?? [],
        mixed(owners, run) {
            const involved = testsOf(owners);
            for (const test of involved) gap(test, "foreign-listener");
            return () => frames.run({ account, foreign: "foreign-listener", tests: involved, owners }, run);
        },
        fault,
    });
    hook.enable();
    return account;
}
