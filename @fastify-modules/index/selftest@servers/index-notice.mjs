// @DOC Pins the SPA page's optional line (indexNotice hook): without a notice the page is sent byte for byte; with one, a single escaped element before </body>, no-store, no cookie and no link
import assert from "node:assert/strict";
import routeIndex from "../hooks@servers/route.index.mjs";

const HTML = "<!doctype html><html><body><p>&amp;</p></body></html>";

export default async function indexNoticePage() {
    const hook = ß.hooks.indexNotice;
    if (!hook) return ß.selftest.skip("no module answers indexNotice on this deployment");
    let handler;
    await routeIndex.call({ store: { index: { html: () => HTML } } }, { fastify: { get: (path, options, fn) => (handler = fn) } });
    const page = (answer) =>
        hook.withStub(
            async () => answer,
            async () => {
                const reply = { headers: {}, body: null };
                reply.header = (name, value) => ((reply.headers[name] = value), reply);
                reply.type = (type) => reply.header("content-type", type);
                reply.send = (body) => ((reply.body = body), reply);
                await handler({ headers: { accept: "text/html" }, params: { "*": "/" } }, reply);
                return reply;
            },
        );
    const headers = { "x-boilerplate-spa": "1", "content-type": "text/html", "cache-control": "no-store" };
    for (const answer of [{}, null, undefined, { notice: "" }, { notice: null }, { notice: 1 }]) {
        const plain = await page(answer);
        assert.equal(plain.body, HTML, "answer " + JSON.stringify(answer));
        assert.deepEqual(plain.headers, headers);
    }
    const noted = await page({ notice: "a <b> & c" });
    assert.deepEqual(noted.headers, headers, "never stored, and no cookie");
    const at = HTML.indexOf("</body>");
    const line = noted.body.slice(at, noted.body.length - (HTML.length - at));
    assert.equal(noted.body, HTML.slice(0, at) + line + HTML.slice(at), "one element before </body>");
    assert.match(line, /^<div [^<>]*>a &lt;b&gt; &amp; c<\/div>$/, "escaped text in one element");
    assert.ok(!/href|__vite_hmr|<script/.test(line));
}
