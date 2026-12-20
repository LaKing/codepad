// @DOC MCP Streamable HTTP transport endpoint registration
/* @DOC
## MCP Streamable HTTP Transport

Registers the `/mcp` endpoint using the MCP SDK's StreamableHTTPServerTransport.
Supports SSE streaming, session management, and the current MCP protocol version.

### Endpoints
- POST /mcp - JSON-RPC 2.0 MCP requests (may respond with SSE for streaming)
- GET /mcp - SSE stream for server-initiated messages (requires session)
- DELETE /mcp - Session termination
- GET /mcp/health - Health check endpoint

### Authentication
Every POST, GET and DELETE — including requests that carry an existing session id —
runs `ß.mcpServer.validateRequest()` in its preHandler. The default validator admits
loopback callers that present the provisioned application-administrator token
(`secrets/mcp-local-token.json`) as `Authorization: Bearer …`; loopback alone is never
enough. `/mcp/health` is the only unauthenticated route and returns `{status:"ok"}`.
The mcp-remote module overrides the validator to add OAuth 2.1 for proxied requests.

### Rate limit
A POST of an OAuth session is counted under its user and its client in a sliding window
(`include/rateLimit.mjs`, limits in the instance's `config/mcp-rate-limit.json`) right after the
credential is validated. Over a limit it is answered 429 with `Retry-After`; the first refusal of a
burst writes one audit row (`reason: "rate-limited"`), the later ones in the same window do not.

### Actor identity (admin-assistant-actor-identity)
This route is the MCP transport's single dispatch site, so it is where the ambient
actor is established — the same shape channelio uses for the browser sockets:

- every admitted request (local token → the bound service account; OAuth → the
  authenticated user) runs inside `ß.context.run({ user_id, … })` carrying identity
  ONLY, with empty permissions; `refreshAmbientActor` resolves that user's real grants
  at aid execution time. The transport never selects SYSTEM from a credential.

Nothing downstream selects authority: `invokeAidTool` derives nothing and there is no
marker, token or session shape to present to it. The verdict is read from the local
`authResult`/`request` of the very request the preHandler validated, so no exported
validator or server factory can reproduce the elevation outside this route.

### Long-lived connection handling
MCP sessions are stateful and long-lived: a client may sit idle for minutes
between tool calls (an LLM client thinking) while holding an SSE stream and a
keep-alive POST socket. Two measures keep those from being torn down:
- Only a hijacked GET event stream receives a zero socket timeout and TCP
  keepalive. Heartbeats keep it active; ordinary POST timeout recovery remains.
- Sessions live in an in-memory Map. A client-side connection drop does not
  reliably fire `transport.onclose`, so a periodic reaper closes and removes
  sessions idle past SESSION_IDLE_TTL_MS, preventing unbounded Map growth from
  reconnect churn.
*/

import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { sessionOwner, ownsSession } from "../include/sessionOwner.mjs";
import { createSessionOrigins } from "../include/sessionOrigins.mjs";
import { principalOutcome } from "../include/localAuth.mjs";
import { createRateLimiter, toolCallOf } from "../include/rateLimit.mjs";
import { auditTarget } from "../include/callAudit.mjs";
import { REMOTE_OAUTH } from "../include/remoteSupervision.mjs";
import { randomUUID } from "node:crypto";

export const index = 200;

const SESSION_IDLE_TTL_MS = 30 * 60 * 1000; // reap sessions idle longer than this
const REAP_INTERVAL_MS = 60 * 1000;
const SSE_HEARTBEAT_MS = 15 * 1000; // keepalive comment frame on the standalone GET SSE stream

export default async function mcpHttpTransport({ fastify }) {
    if (typeof ß.mcpServer?.create !== "function") {
        this.err("MCP server factory not available for HTTP transport");
        return;
    }

    // NOTE: do NOT zero keepAliveTimeout/requestTimeout here. An earlier
    // attempt set both to 0 to stop idle-drops, but that removed every
    // recovery path: a lost or wedged response then hangs the client FOREVER
    // (observed: a 22-minute "Calling v4…" stall). The principled idle-drop
    // fix is the GET-stream heartbeat below — it keeps the session's SSE
    // lifeline alive so the client never reinitializes. The Node defaults
    // (keepAliveTimeout 72s, requestTimeout 5min) then provide the recovery
    // the heartbeat doesn't: an idle POST keep-alive socket closes cleanly
    // (the client opens a fresh one; the heartbeat-kept session survives), and
    // a request that cannot complete errors out instead of hanging.

    // Track active sessions (sessionId → { transport, lastActive }).
    // Each request path refreshes lastActive on its entry inline.
    const sessions = new Map();
    // An internal origin handle is distinct from the wire session ID. It is
    // stamped into dispatch context only after this route proves ownership.
    const origins = createSessionOrigins({ ttl: SESSION_IDLE_TTL_MS, resolvePrincipal: (actor) => ß.mcpServer.resolvePrincipal(actor) });
    function forgetSession(sid) {
        const entry = sessions.get(sid);
        origins.forget(entry);
        sessions.delete(sid);
    }
    if (!this.registerSessionOriginLookup(origins.exists) || !this.registerSessionOriginVerifier(origins.revalidate))
        throw new Error("MCP session origin providers are already registered");

    // A dropped client connection does not always fire transport.onclose, so
    // sessions orphaned by reconnect churn would otherwise accumulate forever.
    const reaper = setInterval(() => {
        const now = Date.now();
        for (const [sid, entry] of sessions) {
            if (now - entry.lastActive <= SESSION_IDLE_TTL_MS) continue;
            forgetSession(sid);
            try {
                entry.transport.close();
            } catch {
                // already closed — nothing to do
            }
        }
    }, REAP_INTERVAL_MS);
    reaper.unref?.();

    // Disable per-socket idle timeout and enable TCP keepalive on a hijacked
    // MCP connection so neither side's idle timer tears down the stream.
    // Only the long-lived GET SSE stream needs its inactivity timeout disabled.
    // Do NOT apply this to POST sockets: a short request/response shouldn't have
    // its socket timeout removed, or a wedged handler keeps the socket open
    // indefinitely instead of erroring.
    const holdSocketOpen = (request) => {
        const socket = request.raw.socket;
        socket?.setTimeout?.(0);
        socket?.setKeepAlive?.(true, 30000);
    };

    // One limiter per thread. Only the first refusal of a burst (per key and window) is audited and logged: a runaway loop
    // is answered 429 many times a second, and a row per refusal would flood the ledger it is meant to be visible in.
    const limiter = createRateLimiter();
    // The writer module@mcp.mjs captured (its context, merged into ours), so the route adds no dependency of its own.
    const recordRateLimited = async (owner, body, limited) => {
        const call = toolCallOf(body);
        this.notice("MCP rate limit: user=" + owner.actor + " client=" + owner.client + " — " + limited.message);
        await this.recordToolAudit({
            tool: call?.tool ?? null,
            ...auditTarget(call?.parameters),
            decision: "refused",
            outcome: "refused",
            reason: "rate-limited",
            supervision: REMOTE_OAUTH,
            transport: "mcp",
            oauth_client_id: owner.client,
            session_user_id: owner.actor,
            duration_ms: 0,
        });
    };

    // Shared auth validation for POST and GET routes
    const authPreHandler = async (request, reply) => {
        const authResult = await ß.mcpServer.validateRequest(request);
        if (!authResult.valid) {
            this.notice("MCP auth failed:", authResult.error);
            return reply.code(401).send({
                jsonrpc: "2.0",
                error: { code: -32001, message: authResult.error || "Unauthorized" },
                id: null,
            });
        }
        // Take a private identity snapshot before awaiting principal resolution.
        // A successful validator does not grant ownership of an existing transport.
        const owner = sessionOwner(authResult.session);
        if (!owner) return reply.code(401).send({ jsonrpc: "2.0", error: { code: -32001, message: "Invalid MCP session identity" }, id: null });
        // The remote rate limit (include/rateLimit.mjs), before any principal lookup: OAuth sessions' POSTs only.
        if (request.method === "POST" && owner.client !== null) {
            const limited = limiter.admit({ user: owner.actor, client: owner.client, body: request.body, config: ß.config?.["mcp-server"]?.rateLimit });
            if (limited) {
                if (limited.first) await recordRateLimited(owner, request.body, limited);
                reply.header("Retry-After", String(limited.retryAfter));
                return reply.code(429).send({ jsonrpc: "2.0", error: { code: -32000, message: limited.message }, id: null });
            }
        }
        request.mcpCredential = authResult.credential;
        request.mcpSession = { ...authResult.session, user_id: owner.actor, ...(owner.client === null ? {} : { oauth_client_id: owner.client }) };
        // Every request — new or carrying a session id — proves its principal is still
        // an active account with grants: deletion, deactivation or group changes take
        // effect on the next request of an existing session. Never SYSTEM, never anonymous.
        if (typeof ß.mcpServer.resolvePrincipal !== "function")
            return reply.code(503).send({ jsonrpc: "2.0", error: { code: -32001, message: "Local MCP access is disabled: no principal provider" }, id: null });
        const resolved = await ß.mcpServer.resolvePrincipal(request.mcpSession.user_id);
        const principal = principalOutcome(resolved, request.mcpSession.user_id);
        if (!principal.ok) {
            this.notice("MCP principal refused:", principal.error);
            return reply.code(401).send({ jsonrpc: "2.0", error: { code: -32001, message: principal.error }, id: null });
        }
        // Pass auth to the SDK transport via req.auth → extra.authInfo in handlers
        request.raw.auth = request.mcpSession;
    };

    // Enter the ambient actor context for one SDK dispatch. The SDK creates the
    // request-handler promise synchronously inside handleRequest, so AsyncLocalStorage
    // propagates into the tools/call handler and on into the aid.
    // Local and OAuth requests take the same path: identity only, grants
    // re-resolved at execution (refreshAmbientActor). Nothing here can select
    // SYSTEM; `runAsSystem` stays reserved for boot steps, timers and seeders.
    const withRequestActor = (request, fn, entry = null) => {
        const session = request.mcpSession;
        return ß.context.run(
            {
                user_id: session?.user_id ?? null,
                user_name: session?.user_name ?? null,
                lang: session?.lang || ß.DEFAULT_LANG,
                permissions: {}, // identity only — refreshAmbientActor resolves the real grants
                groups: [],
                mcpOrigin: entry?.origin || null,
            },
            fn,
        );
    };

    function activeSession(request) {
        const sid = request.headers["mcp-session-id"];
        const entry = typeof sid === "string" ? sessions.get(sid) : null;
        return ownsSession(entry, request.mcpSession) && Date.now() - entry.lastActive <= SESSION_IDLE_TTL_MS ? entry : null;
    }

    // Health check endpoint (not part of MCP protocol)
    // Unauthenticated liveness only: no names, versions, counts or session data.
    fastify.get("/mcp/health", async (request, reply) => reply.send({ status: "ok" }));

    // POST /mcp - Client JSON-RPC messages
    fastify.post("/mcp", {
        preHandler: authPreHandler,
        // The tool takes its relation entry snapshot after refreshing its actor (include/toolServer.mjs), not the HTTP hook.
        config: { relationPrepare: false },
        handler: async (request, reply) => {
            const sessionId = request.headers["mcp-session-id"];

            // Existing session — forward to its transport
            if (sessionId) {
                const entry = activeSession(request);
                if (!entry) {
                    return reply.code(404).send({
                        jsonrpc: "2.0",
                        error: { code: -32000, message: "Session not found. Client must reinitialize." },
                        id: null,
                    });
                }
                entry.lastActive = Date.now();
                origins.bind(entry, request.mcpCredential);
                reply.hijack();
                await withRequestActor(request, () => entry.transport.handleRequest(request.raw, reply.raw, request.body), entry);
                return;
            }

            // No session — create new transport for initialization
            const transport = new StreamableHTTPServerTransport({
                sessionIdGenerator: () => randomUUID(),
                // Respond to POST requests with a single plain-JSON body instead
                // of a per-request SSE stream (the SDK default). Simpler, more
                // robust delivery — write body + end, no stream framing pushed
                // through reply.hijack() + the @hono/node-server bridge. Server-
                // initiated notifications still use the standalone GET SSE
                // stream; MCP clients are required to handle both modes.
                enableJsonResponse: true,
            });

            // One MCP server per session. A shared server connected to every
            // transport would misroute replies (the SDK Protocol keeps a single
            // _transport reference); build a fresh one bound to this transport. Built inside the request's
            // actor context, because it composes the session's `initialize` instructions as that actor. A throw
            // here happens before the transport is connected or tracked, so it leaves no half-built session.
            const perSessionServer = await withRequestActor(request, () => ß.mcpServer.create());

            let closed = false;
            transport.onclose = () => {
                closed = true;
                const sid = transport.sessionId;
                if (sid) forgetSession(sid);
            };

            let tracked = false;
            try {
                await perSessionServer.connect(transport);
                reply.hijack();
                await withRequestActor(request, () => transport.handleRequest(request.raw, reply.raw, request.body));
                // A close during initialization must never be followed by registration.
                if (transport.sessionId && !closed) {
                    const entry = { owner: sessionOwner(request.mcpSession), transport, server: perSessionServer, lastActive: Date.now() };
                    sessions.set(transport.sessionId, entry);
                    origins.bind(entry, request.mcpCredential);
                    tracked = true;
                }
            } finally {
                if (!tracked) await perSessionServer.close();
            }
        },
    });

    // GET /mcp - SSE stream for server-initiated messages
    fastify.get("/mcp", {
        preHandler: authPreHandler,
        // The tool takes its relation entry snapshot after refreshing its actor (include/toolServer.mjs), not the HTTP hook.
        config: { relationPrepare: false },
        handler: async (request, reply) => {
            const entry = activeSession(request);

            if (!entry) {
                return reply.code(400).send({
                    jsonrpc: "2.0",
                    error: { code: -32000, message: "Invalid or missing session ID" },
                    id: null,
                });
            }

            entry.lastActive = Date.now();
            origins.bind(entry, request.mcpCredential);
            reply.hijack();
            holdSocketOpen(request);

            // The MCP SDK (1.25.x) sends no keepalive on the standalone GET SSE
            // stream. A silent stream looks dead to the client, which then tears
            // down and reinitializes (session churn); it would also let the
            // reaper evict this still-live session, since lastActive only moves
            // on request arrival. A periodic SSE comment frame (ignored by SSE
            // parsers) keeps the stream demonstrably alive AND refreshes
            // lastActive so the reaper never reaps a streaming session. First
            // tick is well after the SDK has written the SSE response headers.
            const raw = reply.raw;
            const heartbeat = setInterval(() => {
                try {
                    raw.write(": keepalive\n\n");
                    entry.lastActive = Date.now();
                } catch {
                    clearInterval(heartbeat);
                }
            }, SSE_HEARTBEAT_MS);
            heartbeat.unref?.();
            const stopHeartbeat = () => clearInterval(heartbeat);
            raw.on("close", stopHeartbeat);
            raw.on("error", stopHeartbeat);
            request.raw.on?.("close", stopHeartbeat);

            try {
                await withRequestActor(request, () => entry.transport.handleRequest(request.raw, reply.raw), entry);
            } finally {
                stopHeartbeat();
            }
        },
    });

    // DELETE /mcp - Session termination
    fastify.delete("/mcp", {
        preHandler: authPreHandler,
        // The tool takes its relation entry snapshot after refreshing its actor (include/toolServer.mjs), not the HTTP hook.
        config: { relationPrepare: false },
        handler: async (request, reply) => {
            const sessionId = request.headers["mcp-session-id"];
            const entry = activeSession(request);
            if (entry) {
                // Revoke lifetime evidence before awaiting transport shutdown.
                forgetSession(sessionId);
                await entry.transport.close();
            }
            return reply.code(200).send();
        },
    });

    this.msg("MCP Streamable HTTP transport registered at /mcp");
}
