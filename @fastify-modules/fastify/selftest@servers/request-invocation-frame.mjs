// @DOC Real HTTP regression: one request is one invocation frame — the same memo from onRequest through body parsing, the handler after an await and onSend, a fresh one per request, and closed when the response ends (hijacked replies included)
//
// The frame is what a relation rule resolution is memoized in (database/include/relationRules.mjs): one memo per request
// means one resolution per collection per request; database/selftest@worker/invocation-frame pins that a frame evaluates
// a rule once. On an isolated context, as request-context.mjs, so no thread state is touched.
import assert from "node:assert/strict";
import { request as httpRequest, Agent } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import Fastify from "fastify";
import { installRequestContext } from "../include/request-context.mjs";

export default async function () {
    const context = await ß.context.isolated();
    const app = Fastify();
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    const seen = new Map(); // request id → { hook: memo }
    const late = [];
    installRequestContext(app, context);
    app.decorateRequest("session", null);
    const note = (request, hook) => {
        const memos = seen.get(request.id) ?? {};
        memos[hook] = context.invocationMemo();
        seen.set(request.id, memos);
    };
    app.addHook("onRequest", async (request) => {
        request.session = { user_id: "relation-http", permissions: {}, groups: [] };
        note(request, "onRequest");
    });
    app.addHook("preValidation", async (request) => note(request, "preValidation"));
    app.addHook("onSend", async (request) => note(request, "onSend"));
    app.route({
        method: ["POST"],
        url: "/read",
        handler: async (request) => {
            await delay(5);
            note(request, "handler");
            context.invocationMemo()?.set("probe", request.id);
            // Work deferred past the response sees a closed frame.
            setTimeout(() => late.push(context.invocationMemo()), 50);
            return { ok: true };
        },
    });
    app.route({
        method: ["GET"],
        url: "/hijack",
        handler: async (request, reply) => {
            note(request, "handler");
            reply.hijack();
            setTimeout(() => late.push(context.invocationMemo()), 50);
            reply.raw.end("{}");
        },
    });

    const send = (path, body) =>
        new Promise((resolve, reject) => {
            const req = httpRequest(
                {
                    hostname: "127.0.0.1",
                    port: app.server.address().port,
                    path,
                    method: body === undefined ? "GET" : "POST",
                    agent,
                    headers: { "content-type": "application/json" },
                },
                (res) => {
                    res.resume();
                    res.on("end", () => resolve(res.statusCode));
                },
            );
            req.on("error", reject);
            if (body !== undefined) {
                // Split body: parsing resumes later, through the request's AsyncResource.
                req.write(body.slice(0, 1));
                setTimeout(() => req.end(body.slice(1)), 5);
            } else req.end();
        });

    try {
        await app.listen({ port: 0, host: "127.0.0.1" });
        assert.equal(await send("/read", '{"a":1}'), 200);
        assert.equal(await send("/read", '{"a":2}'), 200);
        assert.equal(await send("/hijack"), 200);
        await delay(120);
        const requests = [...seen.values()];
        assert.equal(requests.length, 3);
        for (const memos of requests.slice(0, 2)) {
            const memo = memos.onRequest;
            assert.ok(memo instanceof Map, "onRequest has no invocation memo");
            for (const hook of ["preValidation", "handler", "onSend"]) assert.equal(memos[hook], memo, hook + " runs in another frame than onRequest");
        }
        assert.notEqual(requests[0].onRequest, requests[1].onRequest, "two requests on one keep-alive socket shared a frame");
        assert.equal(requests[0].onRequest.get("probe") !== undefined, true, "the handler's memo is not the request's");
        assert.ok(requests[2].handler instanceof Map, "the hijacked route ran outside a frame");
        assert.deepEqual(late, [null, null, null], "work after the response (hijacked included) still saw an open frame");
    } finally {
        agent.destroy();
        await app.close();
    }
}
