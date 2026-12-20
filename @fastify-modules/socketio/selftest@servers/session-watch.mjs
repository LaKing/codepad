// @DOC The session watch ends a socket whose cookie is missing, forged, replaced, revoked or anonymous, at connect and reconnect; it keeps a signed-in one, a store fault never reads as signed out, and no identity enters socket.data.
import assert from "node:assert/strict";
import { sessionWatch } from "../include/sessionWatch.mjs";
import { revokeSessionSockets } from "../include/revoke-session.mjs";

const COOKIE = "selftest-session";

function socketDouble(cookie) {
    return {
        connected: true,
        data: {},
        handshake: { headers: { cookie } },
        events: [],
        emit(event) {
            this.events.push(event);
        },
        disconnect(close) {
            this.connected = false;
            this.events.push(close === true ? "disconnect" : "disconnect without close");
        },
    };
}

// `read` is the store: what decryptSession puts on the request, or a throw for a fault.
async function connect(cookie, read) {
    const faults = [];
    const fastify = {
        parseCookie: (header) => (header ? { [COOKIE]: header } : {}),
        unsignCookie: (signed) => (signed.startsWith("signed:") ? { valid: true, value: signed.slice(7) } : { valid: false, value: null }),
        decryptSession(signed, request, done) {
            Promise.resolve()
                .then(read)
                .then(
                    (session) => {
                        request.session = session;
                        done();
                    },
                    (error) => done(error),
                );
        },
    };
    const socket = socketDouble(cookie);
    const handled = sessionWatch({ fastify, cookieName: COOKIE, fault: (error) => faults.push(error.message) })(socket);
    return { socket, handled, faults };
}

async function outcome(cookie, read) {
    const { socket, handled, faults } = await connect(cookie, read);
    await handled;
    return { events: socket.events, data: socket.data, faults };
}

const ENDED = ["session-ended", "disconnect"];
const unread = () => assert.fail("the store must not be read");

export default async function () {
    const live = await outcome("signed:one", () => ({ sessionId: "one", user_id: "selftest-user", permissions: { admin: true } }));
    assert.deepEqual(live, { events: [], data: { httpSessionId: "one" }, faults: [] }, "a signed-in session is watched, and only its id is kept");

    assert.deepEqual((await outcome("", unread)).events, ENDED, "no session cookie");
    assert.deepEqual((await outcome("forged:one", unread)).events, ENDED, "a cookie with a bad signature");
    assert.deepEqual((await outcome("signed:one", () => ({ sessionId: "two" }))).events, ENDED, "a store miss: the store minted a fresh session");
    assert.deepEqual((await outcome("signed:one", () => ({ sessionId: "two", user_id: "selftest-user" }))).events, ENDED, "a session that is not the pinned one");
    // A reload in another tab after the logout puts a stored session without a user in the shared cookie.
    assert.deepEqual((await outcome("signed:one", () => ({ sessionId: "one", lang: "en" }))).events, ENDED, "an anonymous session counts as ended");

    const faulted = await outcome("signed:one", () => {
        throw new Error("selftest store fault");
    });
    assert.deepEqual(faulted, { events: [], data: { httpSessionId: "one" }, faults: ["selftest store fault"] }, "a store fault keeps the watch open and tells nothing");

    // The revocation arrives while the store is read: the pinned id finds the socket, and the late answer adds nothing.
    let answer;
    const racing = await connect("signed:one", () => new Promise((resolve) => (answer = resolve)));
    await new Promise((resolve) => setImmediate(resolve));
    revokeSessionSockets([racing.socket], "one");
    assert.deepEqual(racing.socket.events, ENDED, "a revocation during the read ends the watch at once");
    answer({ sessionId: "one", user_id: "selftest-user" });
    await racing.handled;
    assert.deepEqual(racing.socket.events, ENDED, "one signal and one cut");
}
