// @DOC Pins the per-packet session-binding gate on a socket double: packets reach their handlers in arrival order even when an earlier check is slower, a refusal is sticky (later packets refused without another check), an anonymous socket is not checked, a verify fault refuses through `fault`, and a socket refused at admission still has its stale stored session revoked and is told session-ended before the cut (a fault tells nothing).
import assert from "node:assert/strict";
import { installSessionBindingGate } from "../include/sessionBindingGate.mjs";
import { socketSessionBinding, checkRefusedSocket } from "../include/socketSessionBinding.mjs";

function socketDouble(data) {
    return { data, middleware: null, use(fn) { this.middleware = fn; } };
}
const send = (socket, name) => new Promise((resolve) => socket.middleware([name], (e) => resolve({ name, error: e ?? null })));

export default async function () {
    // Ordering: the first check is slow, the second fast; next() must still run first-then-second.
    const ordered = socketDouble({ user_id: "selftest-user" });
    const delays = [40, 0];
    const order = [];
    installSessionBindingGate(ordered, { verify: () => new Promise((r) => setTimeout(() => r(true), delays.shift())), refuse: () => {}, fault: () => {} });
    await Promise.all([send(ordered, "first").then((r) => order.push(r.name)), send(ordered, "second").then((r) => order.push(r.name))]);
    assert.deepEqual(order, ["first", "second"], "packets keep their arrival order");

    // Sticky refusal.
    const refused = socketDouble({ user_id: "selftest-user" });
    let checks = 0;
    let refusals = 0;
    installSessionBindingGate(refused, { verify: async () => (++checks, false), refuse: () => ++refusals, fault: () => {} });
    const first = await send(refused, "a");
    const second = await send(refused, "b");
    assert.ok(first.error && second.error, "refused packets do not reach a handler");
    assert.deepEqual([checks, refusals], [1, 1], "refusal is sticky: one check, one refusal");

    // Anonymous socket: no check.
    const anonymous = socketDouble({});
    let anonymousChecks = 0;
    installSessionBindingGate(anonymous, { verify: async () => (++anonymousChecks, false), refuse: () => {}, fault: () => {} });
    assert.equal((await send(anonymous, "x")).error, null, "anonymous packet passes");
    assert.equal(anonymousChecks, 0, "anonymous socket is not checked");

    // Verify fault: refused through fault, not refuse.
    const faulted = socketDouble({ user_id: "selftest-user" });
    const seen = { refuse: 0, fault: 0 };
    installSessionBindingGate(faulted, { verify: async () => { throw new Error("selftest fault"); }, refuse: () => ++seen.refuse, fault: () => ++seen.fault });
    assert.ok((await send(faulted, "y")).error, "fault: packet refused");
    assert.deepEqual(seen, { refuse: 0, fault: 1 }, "fault: handled by fault");

    // A socket the socket hook refused (e.g. a recreated account without thread access) still has its stale session
    // revoked: the exact branch socketio.init runs before dropping it. The stored session is the decryptSession double.
    const refusedAdmission = async ({ holds, pinned }) => {
        const revoked = [];
        const stored = { sessionId: "selftest-pinned-" + process.pid, user_id: "selftest-user", user_gen: "old" };
        const fastify = { decryptSession: (signed, request, cb) => { request.session = { ...stored }; cb(); } };
        const events = [];
        const socket = { data: { httpSessionId: pinned, user_id: "selftest-user" }, disconnected: false, emit: (event) => events.push(event), disconnect() { this.disconnected = true; events.push("disconnect"); } };
        const binding = socketSessionBinding({ fastify, socket, signedId: "s:signed", httpSessionId: pinned, verify: async () => holds, revoke: async (session) => revoked.push(session.sessionId), notice: () => {} });
        await checkRefusedSocket({ fastify, signedId: "s:signed", getPlainSession: (session) => ({ ...session }), binding });
        return { revoked, socket, events, binding };
    };
    const stale = await refusedAdmission({ holds: false, pinned: "selftest-pinned-" + process.pid });
    assert.deepEqual(stale.revoked, ["selftest-pinned-" + process.pid], "refused admission: the stale stored session is revoked");
    assert.ok(stale.socket.disconnected && stale.socket.data.user_id === undefined, "refused admission: identity stripped, socket disconnected");
    assert.deepEqual(stale.events, ["session-ended", "disconnect"], "refused admission: the page is told before the cut");
    const before = stale.events.length;
    await ß.selftest.captureErrors(async () => stale.binding.fault(new Error("selftest fault")));
    assert.deepEqual(stale.events.slice(before), ["disconnect"], "a fault cuts the socket and never claims a logout");
    const held = await refusedAdmission({ holds: true, pinned: "selftest-pinned-" + process.pid });
    assert.deepEqual(held.revoked, [], "refused admission with a holding session: nothing revoked (admission alone drops it)");
    const other = await refusedAdmission({ holds: false, pinned: "selftest-other-" + process.pid });
    assert.deepEqual(other.revoked, [], "a session that is not the pinned one is never revoked");
}
