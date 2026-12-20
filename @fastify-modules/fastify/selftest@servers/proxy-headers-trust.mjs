// @DOC Selftest: the proxy's boilerplate-* headers survive a proxied request of a REMOTE visitor (loopback peer, X-Forwarded-For of the client) and are stripped from any non-loopback peer, also under trustProxy.
//
// Pins include/proxy-headers.mjs on the installed Fastify with in-process inject. The first case is the regression: the
// rule used to test request.ip, which trustProxy resolves to the remote client, so every real visitor lost the
// original host and the threads saw the proxy's upstream Host (localhost:<port>).
import Fastify from "fastify";
import assert from "node:assert/strict";
import { stripUntrustedProxyHeaders } from "../include/proxy-headers.mjs";

export default async function () {
    const app = Fastify({ trustProxy: ["127.0.0.1", "::1"] });
    app.addHook("onRequest", async (request) => stripUntrustedProxyHeaders(request));
    app.get("/fixture-proxy-headers", async (request) => ({ ip: request.ip, host: request.headers["boilerplate-host"] || null, thread: request.headers["boilerplate-thread"] || null }));
    const call = (remoteAddress, headers) => app.inject({ method: "GET", url: "/fixture-proxy-headers", remoteAddress, headers: { host: "localhost:8008", ...headers } });
    const stamped = { "boilerplate-host": "brand.example", "boilerplate-thread": "brand" };
    try {
        const proxied = (await call("127.0.0.1", { ...stamped, "x-forwarded-for": "203.0.113.5" })).json();
        assert.equal(proxied.ip, "203.0.113.5", "trustProxy resolves the client behind the loopback hop");
        assert.deepEqual([proxied.host, proxied.thread], ["brand.example", "brand"], "a proxied request of a remote visitor keeps the proxy's headers");

        const direct = (await call("10.40.0.1", { ...stamped })).json();
        assert.deepEqual([direct.host, direct.thread], [null, null], "a non-loopback peer cannot assert them");
        const spoofed = (await call("198.51.100.7", { ...stamped, "x-forwarded-for": "127.0.0.1" })).json();
        assert.deepEqual([spoofed.host, spoofed.thread], [null, null], "a forwarded-for of loopback does not make a remote peer trusted");
    } finally {
        await app.close();
    }
}
