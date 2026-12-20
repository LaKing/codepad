// @DOC Shutdown gate for socket.io channel operations (audit 204), driven through the PRODUCTION per-event wrapper with a fixture socket that is already connected: while running an operation runs and answers its callback; once the process is leaving the same existing connection's operation is refused with an error frame and a callback error and the handler never runs; an operation admitted before leaving is counted in flight, the drain waits for it, and the handler's own failure is reported through the registry's error path.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createShutdownGate, wrapSocketHandler, SHUTTING_DOWN } from "../include/shutdownGate.mjs";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export default async function shutdownGate() {
    let state = "running";
    const gate = createShutdownGate({ state: () => state });
    const socket = new EventEmitter();
    socket.data = { eventcount: 0, lang: "en" };
    const emitted = [];
    socket.emit = (...a) => { emitted.push(a); return true; };
    const errors = [];
    let release;
    let ran = 0;
    const fun = async (arg) => { ran += 1; if (arg === "hang") await new Promise((r) => { release = r; }); if (arg === "throw") throw new Error("handler failed"); return { echoed: arg }; };
    const listener = wrapSocketHandler({ socket, fun, identifier: "socket-handler fixture m:c:f", gate, isFunction: (v) => typeof v === "function", isObject: (v) => v !== null && typeof v === "object" && !Array.isArray(v), translate: (t) => t.replace(/##&en (.*?) ##&hu .*?##/, "$1"), onError: (err) => errors.push(err.message) });

    // running: the operation runs and answers
    const answers = [];
    await listener("ping", (r) => answers.push(r));
    assert.deepEqual(answers, [{ echoed: "ping" }]);
    assert.equal(socket.data.eventcount, 1);
    assert.equal(gate.inflight(), 0);

    // an operation admitted BEFORE leaving is in flight and the drain waits for it
    const pending = listener("hang", (r) => answers.push(r));
    await wait(10);
    assert.equal(gate.inflight(), 1);
    state = "leaving";
    const drained = gate.drain(2000);
    await wait(50);
    assert.equal(gate.inflight(), 1, "the drain is still waiting");
    // the SAME existing connection's new operation is refused, the handler never runs
    const before = ran;
    let refusal = null;
    await listener("late", (r) => { refusal = r; });
    assert.equal(ran, before, "no handler ran after leaving");
    assert.equal(refusal?.error, SHUTTING_DOWN);
    assert.ok(emitted.some(([event, text]) => event === "error" && /shutting down/.test(text)), "an error frame was emitted");
    assert.equal(socket.data.eventcount, 3, "refusals are counted as events too");
    // ...and one without a callback is refused silently but still with the frame
    emitted.length = 0;
    await listener("late-no-callback");
    assert.equal(emitted.length, 1);
    // the admitted operation completes; the drain releases
    release();
    await pending;
    assert.deepEqual(answers[1], { echoed: "hang" });
    assert.deepEqual(await drained, { inflight: 0 });
    // a failing handler leaves nothing in flight and reports through the registry's path
    state = "running";
    await listener("throw", () => {});
    assert.deepEqual(errors, ["handler failed"]);
    assert.equal(gate.inflight(), 0);
    // the drain bounds its wait
    gate.enter();
    const t0 = Date.now();
    assert.deepEqual(await gate.drain(100), { inflight: 1 });
    assert.ok(Date.now() - t0 >= 90 && Date.now() - t0 < 1000);
    gate.leave();
}
