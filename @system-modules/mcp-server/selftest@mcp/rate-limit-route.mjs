// @DOC Selftest: POST /mcp of an OAuth session answers 429 with an integer Retry-After once its user or client is over the configured limit, and the burst writes exactly one `rate-limited` audit row and no error line.
//
// A stub validator admits a unique user and client. A matching principal stub refuses that identity after the limiter
// counted it. Every admitted request must reach that refusal, and both over-limit requests must stop before it.
// The requests reach the route without the selftest marker, so an error line there is a devpanel report. The test reads
// the thread's own log writer for it: an idle reporter stores nothing, whatever is logged.
import assert from "node:assert/strict";
import { limitsOf } from "../include/rateLimit.mjs";

export const serial = "replaces the MCP validator and the principal resolver and observes the thread's log writer (ß.LOGGING.captureLines) during the burst";
export const fixtureLifecycle = "a stub validator for a unique fake user and client; the one rate-limited audit_log row of that client is removed at the end";

// A larger limit is a deliberate production-sized setting; sending that many requests is not a selftest.
const MAX_REQUESTS = 1000;

export default async function rateLimitRoute() {
    this.impose(ß.database);
    const port = ß.thread(ß.THREAD)?.roles?.servers?.port;
    if (!port) throw new Error("rate-limit-route: the mcp thread must expose an HTTP port");
    const limits = limitsOf(ß.config?.["mcp-server"]?.rateLimit);
    if (!limits.enabled) return this.ntc("rate-limit-route: the rate limit is disabled in config/mcp-rate-limit.json — not exercised");
    const n = Math.min(limits.perUser, limits.perClient);
    if (n > MAX_REQUESTS) return this.ntc("rate-limit-route: the limit " + n + " is above " + MAX_REQUESTS + " — not exercised");

    const stamp = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6);
    const user = "selftest-rate-limit-user-" + stamp;
    const client = "st-rate-limit-" + stamp;
    const Audit = ß.database("system").collection("audit_log");
    const rows = () => ß.context.runAsSystem(() => Audit().find({ oauth_client_id: client }).toArray());

    const original = ß.mcpServer.validateRequest;
    const resolve = ß.mcpServer.resolvePrincipal;
    let lookups = 0;
    const control = "rate-limit-route control line";
    const red = [];
    const release = ß.LOGGING.captureLines((fd, text) => fd === 2 && red.push(text) > 0 && text === control);
    ß.mcpServer.validateRequest = async () => ({ valid: true, session: { user_id: user, user_name: "Rate limit selftest", permissions: [], oauth_client_id: client } });
    const post = () =>
        fetch("http://127.0.0.1:" + port + "/mcp", {
            method: "POST",
            headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
        });
    try {
        ß.LOGGING.writeLine(2, control);
        assert.deepEqual(red, [control], "the observer sees the thread's error lines");
        ß.mcpServer.resolvePrincipal = async (id) => {
            assert.equal(id, user);
            lookups++;
            return null;
        };
        for (let i = 0; i < n; i++) {
            const res = await post();
            assert.equal(res.status, 401, "request " + (i + 1) + " of " + n + " reaches principal resolution");
            assert.equal((await res.json()).error.message, "Principal could not be resolved");
        }
        const refused = await post();
        const body = await refused.json();
        assert.equal(refused.status, 429);
        const retryAfter = refused.headers.get("retry-after");
        assert.match(String(retryAfter), /^[1-9]\d*$/, "Retry-After is a positive integer of seconds");
        assert.ok(Number(retryAfter) <= limits.windowMs / 1000);
        assert.match(body?.error?.message || "", /Rate limit exceeded/);

        const again = await post();
        await again.arrayBuffer();
        assert.equal(again.status, 429);
        assert.equal(lookups, n, "neither over-limit request reached the principal resolver");

        const written = await rows();
        assert.equal(written.length, 1, "a burst writes one audit row, got " + written.length);
        assert.deepEqual([written[0].outcome, written[0].reason, written[0].actor_id, written[0].transport], ["refused", "rate-limited", user, "mcp"]);
        const faults = red.filter((text) => text.includes(stamp));
        assert.deepEqual(faults, [], "a refused request writes no error line");
    } finally {
        release();
        ß.mcpServer.resolvePrincipal = resolve;
        ß.mcpServer.validateRequest = original;
        await ß.context.runAsSystem(() => Audit().deleteMany({ oauth_client_id: client }));
    }
}
