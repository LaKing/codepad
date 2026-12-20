// @DOC Verifies that page settings survive HTML parsing and stay out of build constants.
import assert from "node:assert/strict";
import buildConstants from "../hooks@builder/build.boilerplate-constants.mjs";
import runtimeTransform, { pageTransform } from "../run/runtimeTransform.mjs";

export const system = true;

function readPage(transform) {
    const html = transform("<html><head><title>Test</title></head><body></body></html>");
    const match = html.match(/<script type="application\/json" id="bp-runtime">([^<]+)<\/script>/);
    assert.ok(match);
    return JSON.parse(match[1]);
}

export default async function () {
    const data = { HOSTNAME: "example.test", INSTANCE_TAG: "-8443", GOOGLE_CLIENT_ID: "</ScRiPt><script>$&", PRIVACY_NOTICE: [{ lang: "hu", href: "https://example.test/a?b=1&c=2" }] };
    assert.deepEqual(readPage(pageTransform({ ...data, client_secret: "excluded" })), data);
    assert.deepEqual(readPage(await runtimeTransform("admin")), { HOSTNAME: ß.HOSTNAME, INSTANCE_TAG: ß.INSTANCE_TAG || "" });
    const constants = buildConstants({ lang: "hu" });
    assert.equal(constants.LANG, "hu");
    for (const name of Object.keys(data)) assert.equal(Object.hasOwn(constants, name), false);
}
