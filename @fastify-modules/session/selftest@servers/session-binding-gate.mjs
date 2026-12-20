// @DOC Pins the HTTP session-binding gate with provider doubles: a holding session passes untouched, a refused one is cleared through run.refuseSession (fresh id, old id destroyed in the store) and the request goes on, a provider fault answers 503 and keeps the session, an anonymous request is not checked; the provider holder is set-once.
import assert from "node:assert/strict";
import { sessionBindingGate } from "../hooks@servers/fastify.session-binding.mjs";

function reply() {
    return { statusCode: 200, body: undefined, code(n) { this.statusCode = n; return this; }, send(b) { this.body = b; return this; } };
}

export default async function () {
    const calls = [];
    const context = (verdict) => ({
        verifySessionBinding: async (session) => { calls.push(session.user_id); if (verdict instanceof Error) throw verdict; return verdict; },
        ntc: () => {},
        run: { refuseSession: async (request) => { request.refused = true; } },
    });
    const request = () => ({ session: { sessionId: "selftest-sid", user_id: "selftest-user", user_gen: "g" } });

    const held = request();
    const okReply = reply();
    assert.equal(await sessionBindingGate(context(true))(held, okReply), undefined, "holding: the chain goes on");
    assert.deepEqual([held.refused, okReply.statusCode], [undefined, 200], "holding: nothing cleared, no reply");

    const refused = request();
    const refusedReply = reply();
    await sessionBindingGate(context(false))(refused, refusedReply);
    assert.deepEqual([refused.refused, refusedReply.statusCode, refusedReply.body], [true, 200, undefined], "refused: cleared, the request continues unauthenticated");

    const faulted = request();
    const faultReply = reply();
    const { errors } = await ß.selftest.captureErrors(() => sessionBindingGate(context(new Error("selftest store fault")))(faulted, faultReply));
    assert.deepEqual([faulted.refused, faultReply.statusCode], [undefined, 503], "fault: 503, the session is kept");
    assert.deepEqual(errors.map((e) => [e.source, e.error?.message]), [["đ", "selftest store fault"]]);

    calls.length = 0;
    await sessionBindingGate(context(false))({ session: {} }, reply());
    assert.deepEqual(calls, [], "anonymous: not checked");

    // The real clearing step on a request double: the request ends with an empty session under a fresh id and the old id is destroyed in the store.
    const destroyed = [];
    const live = {
        session: { sessionId: "selftest-refused-" + process.pid, user_id: "selftest-user", user_gen: "g" },
        sessionStore: { destroy: (id, cb) => { destroyed.push(id); cb(); } },
    };
    live.session.regenerate = async () => { live.session = { sessionId: "selftest-fresh-" + process.pid }; };
    await this.run.refuseSession(live);
    assert.deepEqual([live.session.user_id, live.session.sessionId, destroyed], [undefined, "selftest-fresh-" + process.pid, ["selftest-refused-" + process.pid]], "refuseSession: fresh empty session, old id destroyed");

    // regenerate fails: the identity is cleared in place and the old id is still destroyed in the store.
    const failedDestroy = [];
    const failing = {
        session: { sessionId: "selftest-stuck-" + process.pid, user_id: "selftest-user", user_gen: "g", regenerate: async () => { throw new Error("selftest regenerate fault"); } },
        sessionStore: { destroy: (id, cb) => { failedDestroy.push(id); cb(); } },
    };
    const { errors: regenerateErrors } = await ß.selftest.captureErrors(() => this.run.refuseSession(failing));
    assert.deepEqual([failing.session.user_id, failing.session.user_gen, failedDestroy], [undefined, undefined, ["selftest-stuck-" + process.pid]], "regenerate fault: identity cleared, old id still destroyed");
    assert.deepEqual(regenerateErrors.map((e) => [e.source, e.error?.message]), [["đ", "selftest regenerate fault"]]);

    // Set-once, against the live holder: a different provider is refused and the registered one stays; an identical
    // repeat is a no-op. run/ functions are async (the run loader wraps them), so the refusal is a rejection.
    const registered = this.sessionBinding.provider;
    if (registered !== null) {
        const expected = "session sessionBinding is already wired to another provider";
        const refused = await ß.selftest.captureErrors(() => assert.rejects(this.run.registerSessionBinding({ verify: async () => true }), { message: expected }));
        assert.deepEqual(refused.errors.map((e) => [e.source, e.error?.message]), [["đ", expected]]);
        await this.run.registerSessionBinding(registered);
        assert.equal(this.sessionBinding.provider, registered, "the registered provider is untouched");
    }
}
