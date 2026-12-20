// @DOC Real HTTP regression: boot SYSTEM cannot leak into requests, parsing, errors or concurrent sessions.
import assert from "node:assert/strict";
import { request as httpRequest, Agent } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import Fastify from "fastify";
import { installRequestContext } from "../include/request-context.mjs";

export default async function () {
    const context = await ß.context.isolated();
    const app = Fastify();
    const agent = new Agent({ keepAlive: true, maxSockets: 2 });
    const seen = new Set();
    const errors = [];
    installRequestContext(app, context);
    app.decorateRequest("session", null);
    app.addHook("onRequest", async (request) => {
        assert.equal(context.isSystem(), false);
        assert.equal(context().user_id, null);
        assert.equal(seen.has(context()), false, "requests share a store");
        seen.add(context());
        context.assign({ marker: request.id });
        // Simulate a validated server session, not a client-provided identity.
        if (request.url === "/authenticated") request.session = { user_id: "alice", permissions: { read: true }, groups: ["guests"] };
    });
    for (const hook of ["preValidation", "preHandler", "onResponse"]) {
        app.addHook(hook, async (request) => {
            assert.equal(context.isSystem(), false, hook);
            assert.equal(context().marker, request.id, hook + " lost request context");
        });
    }
    app.setErrorHandler((error, request, reply) => {
        errors.push({ system: context.isSystem(), marker: context().marker, id: request.id });
        reply.code(error.statusCode || 500).send({ failed: true });
    });
    app.route({ method: ["GET", "POST"], url: "/*", handler: async (request) => {
        const store = context();
        await delay(5);
        assert.equal(context(), store);
        assert.equal(context.isSystem(), false);
        assert.equal(context().marker, request.id);
        await context.runAsSystem(async () => {
            await delay(1);
            assert.equal(context.isSystem(), true);
        });
        assert.equal(context(), store, "explicit elevation leaked");
        if (request.url === "/error") throw new Error("intentional fixture error");
        return { system: context.isSystem(), user_id: context().user_id, permissions: context().permissions, groups: context().groups };
    } });

    async function request(path, body) {
        return await new Promise((resolve, reject) => {
            const req = httpRequest({ hostname: "127.0.0.1", port: app.server.address().port, path,
                method: body === undefined ? "GET" : "POST", agent,
                headers: { "content-type": "application/json", "user_id": "forged", "permissions": "system" } }, (res) => {
                let data = "";
                res.setEncoding("utf8");
                res.on("data", (chunk) => { data += chunk; });
                res.on("end", () => resolve({ status: res.statusCode, data: JSON.parse(data) }));
            });
            req.on("error", reject);
            req.setTimeout(5000, () => req.destroy(new Error("HTTP fixture timed out")));
            if (body !== undefined) {
                req.write(body.slice(0, 1));
                setTimeout(() => req.end(body.slice(1)), 5);
            } else req.end();
        });
    }

    try {
        // Deliberately bind under SYSTEM: the request hook must independently protect the boundary.
        await context.runAsSystem(() => app.listen({ port: 0, host: "127.0.0.1" }));
        for (let round = 0; round < 3; round++) {
            const [authenticated, anonymous] = await Promise.all([request("/authenticated"), request("/anonymous", '{"user_id":"forged"}')]);
            assert.deepEqual(authenticated.data, { system: false, user_id: "alice", permissions: { read: true }, groups: ["guests"] });
            assert.deepEqual(anonymous.data, { system: false, user_id: null, permissions: {}, groups: [] });
        }
        assert.equal((await request("/malformed", "{")).status, 400);
        assert.equal((await request("/error")).status, 500);
        assert.equal(errors.length, 2);
        for (const error of errors) {
            assert.equal(error.system, false);
            assert.equal(error.marker, error.id);
        }
        assert.equal(seen.size, 8);
    } finally {
        agent.destroy();
        await app.close();
    }
}
