// @DOC Regression: the HTTP Basic route hook — loopback bypass, session continuation, IP admission, Basic success/failure/malformed, colon passwords, and the claimed-username binding (audit 2026-07-02 #012) — each with its login record.
// Safe on a live thread: a fake fastify captures the onRequest handler; no server, no network, no files.
import sha512Hex, * as helpers from "../fun/credentials.mjs";
import routeHook from "../hooks@servers/route.basicauth.mjs";

function assert(condition, message) {
    if (!condition) throw new Error("route-basicauth: " + message);
}

function harness(authenticate) {
    const credentials = (...args) => sha512Hex(...args);
    Object.assign(credentials, helpers);
    const records = [];
    const ctx = { fun: { credentials }, authenticate, run: { logLogin: async (record) => { records.push(record); return record; } } };
    const hooks = {};
    const fastify = { addHook: (name, fn) => { hooks[name] = fn; } };
    return { ctx, hooks, fastify, records };
}

function request({ peer = "203.0.113.9", ip = "203.0.113.9", authorization, session = {} } = {}) {
    const saved = [];
    const req = { socket: { remoteAddress: peer }, ip, headers: {}, session: Object.assign(session, { save: async () => { saved.push({ ...session }); } }) };
    if (authorization !== undefined) req.headers.authorization = authorization;
    const reply = { status: null, headers: {}, body: undefined, code(c) { this.status = c; return this; }, header(k, v) { this.headers[k] = v; return this; }, send(b) { this.body = b; return this; } };
    return { req, reply, saved };
}

const basic = (user, pass) => "Basic " + Buffer.from(user + ":" + pass).toString("base64");

export default async function () {
    // A chain that behaves like the real one: IP admits "ipuser" from 198.51.100.7; alice's password is "pw:with:colon".
    const authenticate = async ({ username, password, req }) => {
        if (username === undefined) return req.ip === "198.51.100.7" ? { username: "ipuser", source: "ip" } : {};
        if (username === "alice" && password === "pw:with:colon") return { username, source: "userdir" };
        if (username === "mallory") return { username: "alice", source: "userdir" }; // a misbehaving hook substituting an identity
        return { reason: username === "alice" ? "bad-password" : "unknown-user" };
    };
    const h = harness(authenticate);
    await routeHook.call(h.ctx, { fastify: h.fastify });
    const onRequest = h.hooks.onRequest;
    assert(typeof onRequest === "function", "registersOnRequest");

    // loopback peer bypass: no auth, no record — even with a forged X-Forwarded-For resolved ip
    let t = request({ peer: "127.0.0.1", ip: "203.0.113.9" });
    assert((await onRequest(t.req, t.reply)) === undefined && t.reply.status === null && h.records.length === 0, "loopbackBypassSilent");
    t = request({ peer: "::ffff:127.0.0.1" });
    await onRequest(t.req, t.reply);
    assert(t.reply.status === null && h.records.length === 0, "mappedLoopbackBypass");

    // an established session is continuation: no record
    t = request({ session: { username: "alice" } });
    await onRequest(t.req, t.reply);
    assert(t.reply.status === null && h.records.length === 0, "sessionContinuationSilent");

    // IP admission: session bound, success record with source ip
    t = request({ ip: "198.51.100.7" });
    await onRequest(t.req, t.reply);
    assert(t.saved.length === 1 && t.req.session.username === "ipuser", "ipAdmissionSetsSession");
    assert(h.records.length === 1 && h.records[0].outcome === "success" && h.records[0].source === "ip" && h.records[0].username === "ipuser" && h.records[0].ip === "198.51.100.7" && h.records[0].surface === "http", "ipAdmissionRecorded " + JSON.stringify(h.records[0]));

    // bare challenge: 401 with WWW-Authenticate, no record
    t = request({});
    await onRequest(t.req, t.reply);
    assert(t.reply.status === 401 && /Basic realm="Codepad"/.test(t.reply.headers["WWW-Authenticate"]) && h.records.length === 1, "bareChallengeNotAnAttempt");

    // Basic success: session bound to the CLAIMED name, colon password intact, record with source
    t = request({ authorization: basic("alice", "pw:with:colon") });
    await onRequest(t.req, t.reply);
    assert(t.reply.status === null && t.req.session.username === "alice" && t.saved.length === 1, "basicSuccessBindsSession");
    assert(h.records[1].outcome === "success" && h.records[1].username === "alice" && h.records[1].source === "userdir", "basicSuccessRecorded " + JSON.stringify(h.records[1]));

    // wrong password: 401, failure record with the hook's reason
    t = request({ authorization: basic("alice", "nope") });
    await onRequest(t.req, t.reply);
    assert(t.reply.status === 401 && t.req.session.username === undefined && t.saved.length === 0, "wrongPassword401");
    assert(h.records[2].outcome === "failure" && h.records[2].username === "alice" && h.records[2].reason === "bad-password", "wrongPasswordRecorded " + JSON.stringify(h.records[2]));

    // unknown user
    t = request({ authorization: basic("nobody", "x") });
    await onRequest(t.req, t.reply);
    assert(t.reply.status === 401 && h.records[3].reason === "unknown-user" && h.records[3].username === "nobody", "unknownUserRecorded");

    // malformed header: 400, failure record with null username
    for (const bad of ["Bearer abc", "Basic", "Basic ###", "Basic " + Buffer.from("nocolon").toString("base64")]) {
        t = request({ authorization: bad });
        await onRequest(t.req, t.reply);
        assert(t.reply.status === 400, "malformed400 " + bad);
        const last = h.records[h.records.length - 1];
        assert(last.outcome === "failure" && last.username === null && last.reason === "malformed-header", "malformedRecorded " + bad);
    }

    // a hook returning a different username than claimed: 401, no session (pins audit #012)
    t = request({ authorization: basic("mallory", "x") });
    await onRequest(t.req, t.reply);
    assert(t.reply.status === 401 && t.req.session.username === undefined && t.saved.length === 0, "identityMismatchRefused");
    const last = h.records[h.records.length - 1];
    assert(last.outcome === "failure" && last.username === "mallory" && last.reason === "identity-mismatch", "identityMismatchRecorded " + JSON.stringify(last));

    // the password never reaches a record
    assert(!JSON.stringify(h.records).includes("pw:with:colon") && !JSON.stringify(h.records).includes("nope"), "noPasswordInRecords");
    assert(h.records.every((r) => r.surface === "http" && typeof r.ip === "string"), "everyRecordHasSurfaceAndIp");
}
