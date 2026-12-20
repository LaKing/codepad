// @DOC Regression: the Socket.IO auth hook — a valid session admits silently, an IP admission is recorded as a success, and a connection failing both session recovery and IP auth is recorded as a failure (no-session / session-invalid) with ip and time.
// Safe on a live thread: fake fastify cookie/session helpers, fake socket, no network.
/* global ß */
import socketHook from "../hooks@servers/socket.authenticate.mjs";

function assert(condition, message) {
    if (!condition) throw new Error("socket-authenticate: " + message);
}

function harness({ sessions = {}, ipUsers = {} } = {}) {
    const records = [];
    const ctx = {
        authenticate: async ({ req }) => (ipUsers[req.ip] ? { username: ipUsers[req.ip], source: "ip" } : {}),
        run: { logLogin: async (record) => { records.push({ ...record, at: new Date().toISOString() }); return record; } },
    };
    const fastify = {
        parseCookie: (cookie) => Object.fromEntries(cookie.split(";").map((part) => part.trim().split("=", 2))),
        decryptSession: (sessionId, req, done) => { if (sessions[sessionId]) req.session = sessions[sessionId]; done(); },
    };
    return { ctx, fastify, records };
}

const socketWith = (cookie) => ({ handshake: { headers: cookie ? { cookie } : {} } });

export default async function () {
    const name = ß.SESSION_COOKIE_NAME;
    assert(typeof name === "string" && name !== "", "cookieNameKnown");
    const h = harness({ sessions: { good: { username: "alice" }, anonymous: {} }, ipUsers: { "198.51.100.7": "ipuser" } });
    const call = (cookie, ip) => socketHook.call(h.ctx, { fastify: h.fastify, socket: socketWith(cookie), sid: "sid", ip });

    // valid session: admitted, continuation, no record
    let r = await call(name + "=good", "203.0.113.9");
    assert(r.basicauth === true && h.records.length === 0, "validSessionAdmitsSilently");

    // no cookie, IP admits: success record, surface socket
    r = await call(undefined, "198.51.100.7");
    assert(r.basicauth === true && h.records.length === 1, "ipAdmits");
    assert(h.records[0].outcome === "success" && h.records[0].username === "ipuser" && h.records[0].source === "ip" && h.records[0].surface === "socket" && h.records[0].ip === "198.51.100.7", "ipAdmissionRecorded " + JSON.stringify(h.records[0]));

    // no cookie, IP fails: refused, failure record reason no-session with null username, ip and time
    r = await call(undefined, "203.0.113.9");
    assert(!r.basicauth && Object.keys(r).length === 0, "noSessionRefused");
    assert(h.records[1].outcome === "failure" && h.records[1].reason === "no-session" && h.records[1].username === null && h.records[1].ip === "203.0.113.9" && h.records[1].surface === "socket" && /^\d{4}-/.test(h.records[1].at), "noSessionRecorded " + JSON.stringify(h.records[1]));

    // cookie present but the session carries no username, IP fails: reason session-invalid
    r = await call(name + "=anonymous", "203.0.113.9");
    assert(!r.basicauth && h.records[2].reason === "session-invalid" && h.records[2].username === null, "sessionInvalidRecorded " + JSON.stringify(h.records[2]));
    // an unknown session id is invalid too
    r = await call(name + "=stale", "203.0.113.9");
    assert(!r.basicauth && h.records[3].reason === "session-invalid", "unknownSessionIdRecorded");
    // an unrelated cookie is no session at all
    r = await call("other=1", "203.0.113.9");
    assert(!r.basicauth && h.records[4].reason === "no-session", "unrelatedCookieIsNoSession");

    // cookie invalid but IP admits: success, not failure
    r = await call(name + "=stale", "198.51.100.7");
    assert(r.basicauth === true && h.records[5].outcome === "success", "ipAdmitsDespiteStaleCookie");
    assert(h.records.length === 6, "oneRecordPerRefusedOrAdmittedAttempt");
}
