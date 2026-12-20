// @DOC Local MCP admission (audit 461): loopback alone is never enough. The pure decision refuses missing, malformed, duplicate, query-only, wrong-instance and unprovisioned credentials and admits exactly one matching Bearer header; the real route enforces it on POST, GET and DELETE, including requests that carry a session id, and the health route leaks nothing.
import assert from "node:assert/strict";
import net from "node:net";
import { randomBytes } from "node:crypto";
import { validateLocalRequest } from "../include/localAuth.mjs";

const token = randomBytes(32).toString("hex");
const other = randomBytes(32).toString("hex");
const request = (over = {}) => ({ ip: "127.0.0.1", socket: { remoteAddress: "127.0.0.1" }, headers: {}, query: {}, raw: { rawHeaders: [] }, ...over });
const bearer = (value, extra = {}) => request({ headers: { authorization: "Bearer " + value, ...extra.headers }, raw: { rawHeaders: ["Authorization", "Bearer " + value, ...(extra.rawExtra || [])] }, ...extra });

async function rawHttp(port, lines) {
    return new Promise((resolve, reject) => {
        // Keep the write side open until the asynchronous handler has replied.
        const socket = net.createConnection({ port, host: "127.0.0.1" }, () => socket.write(lines.join("\r\n") + "\r\n\r\n"));
        let data = "";
        socket.on("data", (c) => { data += c; });
        socket.on("end", () => resolve(data));
        socket.on("error", reject);
        socket.setTimeout(5000, () => { socket.destroy(); reject(new Error("timeout")); });
    });
}

export default async function () {
    const options = { binding: { token, user_id: "principal-1" }, localAccess: { enabled: true, permissions: ["basic"] } };
    // Admit: exactly one well-formed matching header.
    const ok = validateLocalRequest(bearer(token), options);
    assert.equal(ok.valid, true);
    assert.equal(ok.trustedLocal, undefined, "no trusted-local verdict exists any more");
    assert.equal(ok.principal, "local");
    assert.equal(ok.session.user_id, "principal-1", "the session names the bound principal, nothing else");
    assert.deepEqual(ok.session.permissions, ["basic"], "categories are the transport's ceiling");
    assert.ok(!JSON.stringify(ok).includes(token), "the result never echoes the credential");
    // Refuse, each for its own reason, and never echo the credential.
    const cases = [
        [request(), /Missing Authorization/],
        [bearer(other), /Invalid local MCP token/],
        [bearer(token.slice(0, 63)), /Invalid local MCP token/],
        [bearer(token, { headers: { authorization: "bearer " + token } }), /Malformed/],
        [request({ headers: { authorization: "Basic abc" }, raw: { rawHeaders: ["Authorization", "Basic abc"] } }), /Malformed/],
        [request({ headers: { authorization: "Bearer " + token + " extra" }, raw: { rawHeaders: ["Authorization", "Bearer " + token + " extra"] } }), /Malformed/],
        [bearer(token, { rawExtra: ["Authorization", "Bearer " + other] }), /Ambiguous/],
        [bearer(token, { query: { access_token: token } }), /header only/],
        [request({ query: { token } }), /header only/],
        [bearer(token, { ip: "10.0.0.5", socket: { remoteAddress: "10.0.0.5" } }), /Only local/],
        [bearer(token, { headers: { authorization: "Bearer " + token, "boilerplate-host": "x" } }), /OAuth/],
    ];
    for (const [req, reason] of cases) {
        const verdict = validateLocalRequest(req, options);
        assert.equal(verdict.valid, false, reason + " must refuse");
        assert.match(verdict.error, reason);
        assert.ok(!JSON.stringify(verdict).includes(token) && !JSON.stringify(verdict).includes(other), "refusals never echo credentials");
    }
    // Unprovisioned or disabled: refuse even a matching header.
    for (const [opts, reason] of [[{ binding: undefined, localAccess: {} }, /not provisioned/], [{ binding: { token: "short", user_id: "x" }, localAccess: {} }, /not provisioned/], [{ binding: { token }, localAccess: {} }, /not bound to a principal/], [{ binding: { token, user_id: "" }, localAccess: {} }, /not bound to a principal/], [{ binding: { token, user_id: "x" }, localAccess: {}, principalProvider: false }, /no principal provider/], [{ binding: { token, user_id: "x" }, localAccess: { enabled: false } }, /disabled/]]) {
        assert.match(validateLocalRequest(bearer(token), opts).error, reason);
    }
    // Cross-instance: a token valid elsewhere is refused here.
    assert.match(validateLocalRequest(bearer(other), options).error, /Invalid local MCP token/);

    // The real route: every method, with or without a session id, refuses without the
    // credential; health is minimal. Runs only where the mcp thread listens.
    const port = ß.thread(ß.THREAD)?.roles?.servers?.port;
    if (!port) return;
    const live = ß.config?.["mcp-server"]?.localToken?.user_id ? ß.config["mcp-server"].localToken.token : null;
    const init = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}';
    const post = (headers) => rawHttp(port, ["POST /mcp HTTP/1.1", "Host: 127.0.0.1", "Content-Type: application/json", "Accept: application/json, text/event-stream", "Content-Length: " + Buffer.byteLength(init), ...headers, "Connection: close", "", init].filter((l) => l !== "" || true).join("\r\n").split("\r\n"));
    const status = (response) => Number((response.split("\r\n")[0] || "").split(" ")[1]);
    assert.equal(status(await post([])), 401, "POST without credential");
    assert.equal(status(await post(["Mcp-Session-Id: " + randomBytes(16).toString("hex")])), 401, "POST with a session id but no credential");
    assert.equal(status(await post(["Authorization: Bearer " + other])), 401, "POST with a foreign token");
    assert.equal(status(await rawHttp(port, ["GET /mcp HTTP/1.1", "Host: 127.0.0.1", "Accept: text/event-stream", "Connection: close"])), 401, "GET without credential");
    assert.equal(status(await rawHttp(port, ["DELETE /mcp HTTP/1.1", "Host: 127.0.0.1", "Mcp-Session-Id: x", "Connection: close"])), 401, "DELETE without credential");
    const health = await rawHttp(port, ["GET /mcp/health HTTP/1.1", "Host: 127.0.0.1", "Connection: close"]);
    assert.equal(status(health), 200);
    assert.equal(health.split("\r\n\r\n")[1].trim(), '{"status":"ok"}', "health reports liveness only");
    if (live) {
        const admitted = await post(["Authorization: Bearer " + live]);
        assert.equal(status(admitted), 200, "POST with the provisioned token is admitted");
    }
}
