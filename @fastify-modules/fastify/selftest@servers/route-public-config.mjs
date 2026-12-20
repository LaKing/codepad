// @DOC Selftest: a root preHandler sees a route's `config.public` on root, encapsulated and automatic HEAD routes, never on an unmatched path, and a CORS preflight is answered before it.
//
// The permissions module's requireUser relies on these Fastify behaviours (route config is the only way a route
// declares itself public); this pins them on the installed Fastify and @fastify/cors with in-process inject, no
// socket. The gate here stands in for requireUser: 401 unless the matched route declares public.
import Fastify from "fastify";
import fastifyCors from "@fastify/cors";

const ORIGIN = "https://fixture.example.test";

function assert(condition, message) {
    if (!condition) throw new Error("route-public-config: " + message);
}

export default async function () {
    const app = Fastify();
    const seen = [];
    await app.register(fastifyCors, { origin: [ORIGIN], credentials: true, methods: ["GET", "PUT", "OPTIONS"] });
    app.addHook("preHandler", async (request, reply) => {
        const isPublic = request.routeOptions?.config?.public === true;
        seen.push({ method: request.method, url: request.url, isPublic });
        if (!isPublic) return reply.code(401).send("user required");
    });
    app.get("/fixture-public/root", { config: { public: true } }, async () => "root");
    app.get("/fixture-public/undeclared", async () => "undeclared");
    await app.register(async (child) => {
        child.put("/fixture-public/child", { config: { public: true } }, async () => "child");
    });
    try {
        const call = (method, url, headers = {}) => app.inject({ method, url, headers });

        const root = await call("GET", "/fixture-public/root");
        assert(root.statusCode === 200 && root.body === "root", "a declared root route must pass, got " + root.statusCode);
        const child = await call("PUT", "/fixture-public/child");
        assert(child.statusCode === 200 && child.body === "child", "a declared route inside an encapsulated plugin must pass, got " + child.statusCode);
        const head = await call("HEAD", "/fixture-public/root");
        assert(head.statusCode === 200, "the automatic HEAD route must keep the GET route's config.public, got " + head.statusCode);
        const undeclared = await call("GET", "/fixture-public/undeclared");
        assert(undeclared.statusCode === 401, "an undeclared route under the same prefix must be gated, got " + undeclared.statusCode);

        // Unmatched: whether or not the root preHandler runs on Fastify's 404 route, nothing is served, and if it
        // runs it never sees `public`.
        const before = seen.length;
        const unmatched = await call("GET", "/fixture-public/nobody-owns-this");
        const ranOn404 = seen.length > before;
        assert(unmatched.statusCode === (ranOn404 ? 401 : 404), `an unmatched path must not be served (status ${unmatched.statusCode}, preHandler ran: ${ranOn404})`);
        assert(!ranOn404 || seen.at(-1).isPublic === false, "the 404 route must not carry config.public");

        // A CORS preflight is answered by @fastify/cors in onRequest: the preHandler never sees it.
        const beforePreflight = seen.length;
        const preflight = await call("OPTIONS", "/fixture-public/undeclared", { origin: ORIGIN, "access-control-request-method": "GET" });
        assert(preflight.statusCode === 204, "a preflight must be answered with 204, got " + preflight.statusCode);
        assert(preflight.headers["access-control-allow-origin"] === ORIGIN, "the preflight must allow the fixture origin");
        assert(seen.length === beforePreflight, "the preflight reached the preHandler: " + JSON.stringify(seen.slice(beforePreflight)));
    } finally {
        await app.close();
    }
}
