// @DOC Selftest: the sliding-window limiter admits up to the per-user and per-client limits, refuses with an integer Retry-After, counts a batch per message, frees room as stamps leave the window and reads its limits from the config with per-key defaults.
//
// Pure, on a fake clock. The HTTP 429 and the Retry-After header on POST /mcp are pinned by selftest@mcp/rate-limit-route.
import assert from "node:assert/strict";
import { createRateLimiter, DEFAULTS, limitsOf, messageCount, toolCallOf } from "../include/rateLimit.mjs";

export default async function () {
    let t = 1_000_000;
    const limiter = createRateLimiter({ now: () => t });
    const config = { windowSeconds: 10, perUser: 3, perClient: 5 };
    const admit = (user, client, body = {}) => limiter.admit({ user, client, body, config });

    // per user: 3 admitted, the 4th refused; the refusal is not counted
    for (let i = 0; i < 3; i++) assert.equal(admit("u1", "c1"), null);
    t += 2000;
    const refused = admit("u1", "c1");
    assert.equal(refused.scope, "user");
    assert.equal(refused.retryAfter, 8, "the oldest stamp leaves the 10 s window 8 s later");
    assert.equal(refused.first, true);
    assert.match(refused.message, /Rate limit exceeded \(per user\): retry after 8 s/);
    assert.equal(admit("u1", "c1").first, false, "a later refusal in the same window is not the first");

    // per client: another user of the same client fills the client's remaining 2
    assert.equal(admit("u2", "c1"), null);
    assert.equal(admit("u2", "c1"), null);
    assert.equal(admit("u2", "c1").scope, "client");
    assert.equal(admit("u3", "c2"), null, "another client is not affected");

    // the window slides: after the first stamps leave, the user gets in again
    t += 8000;
    assert.equal(admit("u1", "c1"), null);

    // a batch counts each message; a batch larger than the limit waits a whole window
    assert.equal(messageCount([{}, {}, {}]), 3);
    assert.equal(messageCount([]), 1);
    assert.equal(messageCount({}), 1);
    const big = admit("u9", "c9", [{}, {}, {}, {}]);
    assert.deepEqual([big.scope, big.retryAfter], ["user", 10]);
    assert.equal(admit("u9", "c9", [{}, {}]), null);

    // disabled: nothing is limited
    for (let i = 0; i < 10; i++) assert.equal(limiter.admit({ user: "u1", client: "c1", body: {}, config: { ...config, enabled: false } }), null);

    // limits come from the config, key by key, with the defaults for missing or invalid values
    assert.deepEqual(limitsOf(undefined), { enabled: true, windowMs: DEFAULTS.windowSeconds * 1000, perUser: DEFAULTS.perUser, perClient: DEFAULTS.perClient });
    assert.deepEqual(limitsOf({ perUser: 7, perClient: -1, windowSeconds: "x" }), {
        enabled: true,
        windowMs: DEFAULTS.windowSeconds * 1000,
        perUser: 7,
        perClient: DEFAULTS.perClient,
    });

    // the tool of a refused burst, for its audit row
    assert.deepEqual(toolCallOf([{ method: "ping" }, { method: "tools/call", params: { name: "m.t", arguments: { id: "x" } } }]), { tool: "m.t", parameters: { id: "x" } });
    assert.equal(toolCallOf({ method: "initialize" }), null);

    // expired keys are swept
    t += 60_000;
    for (let i = 0; i < 1000; i++) limiter.take([{ key: "sweep", limit: 1e9, scope: "user" }], { windowMs: 10_000 });
    assert.equal(limiter.size(), 1, "only the key in use remains after a sweep");
}
