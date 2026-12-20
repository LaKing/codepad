// @DOC Selftest: an async handler that sends without returning writes headers twice on an unguarded Fastify, and once behind include/handler-guard.mjs.
//
// The production crash, reproduced in-process. A cookie-bearing request delays the onSend chain
// (standing in for @fastify/session's store save), and a handler calls reply.send() without
// returning the reply. Unguarded, Fastify sends a second time and the second chain's writeHead
// throws ERR_HTTP_HEADERS_SENT. The SAME fixture and the SAME assertion run on an unguarded and a
// guarded instance: the unguarded one must reproduce the second writeHead (otherwise the test
// fails, because it no longer proves anything), the guarded one must not.
//
// Containment: Node's real writeHead is called and its real ERR_HTTP_HEADERS_SENT is recorded
// and swallowed on that one response object, so it never travels up Fastify's hook-runner
// promise and never becomes the unhandled rejection that exits a thread with 110. A late
// write/end on the ended response is dropped as well: Node would report it as an 'error' event
// that nobody listens to.
//
// Timing: the race needs only the handler's resolution (a microtask) to come before the delay
// timer, which the event loop guarantees; 20 ms is arbitrary. No sleep decides an assertion: each
// request is read only after every onSend chain it started has run past the delay. No database.
import { request as httpRequest } from "node:http";
import Fastify from "fastify";
import { installHandlerGuard } from "../include/handler-guard.mjs";

const PAYLOAD = "handler-payload";

function assert(condition, message) {
    if (!condition) throw new Error("async-handler-double-send: " + message);
}

function instrument(raw) {
    let resolve;
    const record = { writeHeads: 0, headersSent: [], lateWrites: 0, pending: 0, settled: new Promise((r) => (resolve = r)) };
    record.resolve = resolve;
    const { writeHead, write, end } = raw;
    raw.writeHead = function (...args) {
        record.writeHeads++;
        try {
            return writeHead.apply(this, args);
        } catch (error) {
            if (error?.code !== "ERR_HTTP_HEADERS_SENT") throw error;
            record.headersSent.push(error);
            return this;
        }
    };
    raw.write = function (...args) {
        if (!this.writableEnded) return write.apply(this, args);
        record.lateWrites++;
        return true;
    };
    raw.end = function (...args) {
        if (!this.writableEnded) return end.apply(this, args);
        record.lateWrites++;
        return this;
    };
    return record;
}

async function fixture(guarded) {
    const app = Fastify();
    const records = new Map();
    const notices = [];
    const failures = [];
    if (guarded) installHandlerGuard(app, { notice: (text) => notices.push(text), failure: (error, context) => failures.push({ error, context }) });
    app.addHook("onRequest", (request, reply, done) => {
        records.set(request.headers["x-probe"], instrument(reply.raw));
        done();
    });
    app.addHook("onSend", (request, reply, payload, done) => {
        const record = records.get(request.headers["x-probe"]);
        record.pending++;
        const finish = () => {
            // done() runs the rest of the chain synchronously: onSendEnd, writeHead, end.
            done(null, payload);
            if (--record.pending === 0) record.resolve();
        };
        if (request.headers.cookie) setTimeout(finish, 20);
        else finish();
    });
    app.get("/offender/:id", async (_request, reply) => {
        reply.send(PAYLOAD);
    });
    // Calls reply.then without returning or awaiting it: still a send-without-return.
    app.get("/observes", async (_request, reply) => {
        reply.send(PAYLOAD);
        reply.then(() => {});
    });
    app.get("/returns", async (_request, reply) => reply.send(PAYLOAD));
    app.get("/silent", async () => undefined);
    app.get("/throws", async (_request, reply) => {
        reply.send(PAYLOAD);
        throw new Error("selftest: thrown after the reply started");
    });
    // Registered later, inside a child context: the guard must cover it too.
    app.register(async (child) => {
        child.get("/late/:id", async (_request, reply) => {
            reply.send(PAYLOAD);
        });
    });
    await app.listen({ port: 0, host: "127.0.0.1" });
    return { app, records, notices, failures };
}

let probes = 0;

async function probe(fx, path, cookie = true) {
    const id = String(++probes);
    const response = await new Promise((resolve, reject) => {
        const headers = { "x-probe": id, ...(cookie ? { cookie: "sessionId=selftest" } : {}) };
        const req = httpRequest({ hostname: "127.0.0.1", port: fx.app.server.address().port, path, agent: false, headers }, (res) => {
            let body = "";
            res.setEncoding("utf8");
            res.on("data", (chunk) => (body += chunk));
            res.on("end", () => resolve({ status: res.statusCode, length: res.headers["content-length"], body }));
        });
        req.on("error", reject);
        req.setTimeout(5000, () => req.destroy(new Error("HTTP fixture timed out")));
        req.end();
    });
    const record = fx.records.get(id);
    assert(record, path + " never reached the fixture");
    let timer;
    const stuck = new Error("async-handler-double-send: " + path + " did not settle its onSend chains");
    const timeout = new Promise((resolve, reject) => (timer = setTimeout(() => reject(stuck), 5000)));
    try {
        await Promise.race([record.settled, timeout]);
    } finally {
        clearTimeout(timer);
    }
    const codes = record.headersSent.map((e) => e.code);
    return { ...response, writeHeads: record.writeHeads, headersSentErrors: codes.length, codes, lateWrites: record.lateWrites };
}

function writes(result) {
    return result.writeHeads + "/" + result.headersSentErrors;
}

export default async function () {
    const unguarded = await fixture(false);
    const guarded = await fixture(true);
    try {
        // ── The control: without the guard the race reproduces the real second writeHead ──
        const raced = await probe(unguarded, "/offender/1");
        assert(writes(raced) === "2/1", "fixture no longer reproduces the race: unguarded writeHeads/ERR_HTTP_HEADERS_SENT were " + writes(raced) + ", expected 2/1");
        assert(raced.codes[0] === "ERR_HTTP_HEADERS_SENT", "the second writeHead must fail with ERR_HTTP_HEADERS_SENT, got " + raced.codes[0]);
        const thrown = await probe(unguarded, "/throws");
        assert(writes(thrown) === "2/1", "unguarded, a throw after the send must reach a second writeHead, got " + writes(thrown));
        assert(writes(await probe(unguarded, "/offender/1", false)) === "1/0", "an anonymous request (no onSend delay) must write headers once even unguarded");
        assert(writes(await probe(unguarded, "/returns")) === "1/0", "a handler that returns the reply must write headers once even unguarded");

        // ── The same assertion behind the guard ──
        for (const path of ["/offender/1?token=SECRET", "/offender/2", "/late/3", "/observes"]) {
            const result = await probe(guarded, path);
            assert(writes(result) === "1/0", path + ": the guard must leave exactly one writeHead, got " + writes(result));
            assert(result.status === 200 && result.body === PAYLOAD && result.lateWrites === 0, path + ": the first reply must arrive intact, got " + JSON.stringify(result));
        }
        const guardedThrow = await probe(guarded, "/throws");
        const keptFirst = writes(guardedThrow) === "1/0" && guardedThrow.body === PAYLOAD;
        assert(keptFirst, "/throws: the guard must keep the first reply and send no 500, got " + JSON.stringify(guardedThrow));
        assert(guarded.failures.length === 1, "a throw after the send must be reported once, got " + guarded.failures.length);
        const failure = guarded.failures[0];
        assert(failure.error.message === "selftest: thrown after the reply started", "the failure must carry the thrown error, got " + failure.error?.message);
        assert(failure.context.method === "GET" && failure.context.route === "/throws", "the failure context must name the route, got " + JSON.stringify(failure.context));
        // A correct `return reply.send(…)` resolves undefined too (Reply is a thenable): no notice for it.
        const noticesBefore = guarded.notices.length;
        assert(writes(await probe(guarded, "/returns")) === "1/0", "a handler that returns the reply must be unaffected by the guard");
        assert(guarded.notices.length === noticesBefore, "a handler that returns the reply was reported: " + JSON.stringify(guarded.notices));

        // ── AC3: one notice per offending route, the registered URL, never the query ──
        assert(guarded.notices.length === 3, "each offending route must be noticed exactly once, got " + JSON.stringify(guarded.notices));
        assert(
            guarded.notices.some((n) => n.includes("GET /observes")),
            "the notice must name GET /observes, got " + JSON.stringify(guarded.notices),
        );
        assert(
            guarded.notices.some((n) => n.includes("GET /offender/:id")),
            "the notice must name GET /offender/:id, got " + JSON.stringify(guarded.notices),
        );
        assert(
            guarded.notices.some((n) => n.includes("GET /late/:id")),
            "the notice must name GET /late/:id, got " + JSON.stringify(guarded.notices),
        );
        assert(!guarded.notices.some((n) => n.includes("SECRET") || n.includes("?")), "a notice carried the query string: " + JSON.stringify(guarded.notices));

        // ── AC2: a handler that resolves undefined without sending keeps Fastify's empty response ──
        const plain = await probe(unguarded, "/silent");
        const kept = await probe(guarded, "/silent");
        const same = kept.status === plain.status && kept.body === plain.body && kept.length === plain.length;
        assert(same, "the guard changed the empty response: " + JSON.stringify({ plain, kept }));
        assert(guarded.notices.length === 3 && guarded.failures.length === 1, "a handler that never sent must not be reported");
    } finally {
        await unguarded.app.close();
        await guarded.app.close();
    }
}
