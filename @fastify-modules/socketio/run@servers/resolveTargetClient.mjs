// @DOC Resolve which browser socket (and its owning thread) an out-of-band call should target
/* @DOC
## resolveTargetClient — pick the browser socket + owning thread for a server-side call

Used by socket-facing aid tools (ui-snapshots capture, interaction-aid) so they
work both IN-APP (the aid runs on the browser's own thread) and OVER MCP (the aid
runs on the `mcp` thread, which owns no browser socket).

Returns one of:
- `{ ok: true, thread, sid }`               — dispatch the work to `thread` for `sid`
- `{ ok: false, error, candidates? }`       — nothing to target / ambiguous; `candidates`
                                               lets the caller surface a pick-list

Resolution order:
1. **Local fast path (in-app).** If a `sid` is given and it resolves on THIS thread
   (`ß.sid(sid)`), the caller already runs where the socket lives — return it directly,
   no fanout. (runFunctionTool's INVALID_SID guard guarantees in-app always hits this.)
2. **Cross-thread discovery (MCP).** Otherwise fan out `ß.rpc.socketio.listSockets`
   across all `servers`-role threads, scoped to the session's user (see below), then:
   - explicit `sid` → must appear among the scoped candidates (else error: gone / not yours)
   - exactly one candidate → auto-target it
   - zero / many candidates → not ok (caller shows the candidate list; decision: "1 → auto, many → list")

User scope (decision: "only the session's user"):
- The MCP path passes a precomputed routing hint `session = { user_id, seeAll }`. `seeAll`
  is set by the transport for the trusted local operator (which has no real browser
  user_id) → every client. Tighten by configuring a real user for
  `mcp-server.localAccess` if app-wide reach is unwanted.
- A real (OAuth) session → only that user's sockets.
- IN-APP there is no `session` at all: the target is scoped against the AMBIENT actor
  (`ß.context.get().user_id`), which the socket transport established. No caller passes
  an identity in — see invariant N of `admin-assistant-actor-identity`.
*/

function clientScope(session) {
    if (!session) return { denied: true };
    // `seeAll` is precomputed by the transport (mcp-server's invokeAidTool). This function
    // must never infer authority from a session SHAPE — a "local"-looking user_id is data.
    if (session.seeAll === true) return { seeAll: true, userId: null };
    return { seeAll: false, userId: session.user_id };
}

export default async function resolveTargetClient({ session, sid } = {}) {
    // 1. In-app fast path — the caller runs on the socket's owning thread already.
    //    The target `sid` is a MODEL-supplied tool parameter, so it must be user-scoped exactly like the
    //    cross-thread branch below — otherwise, on a shared in-app thread (admin/duma/fox) where many
    //    users' sockets coexist, an assistant told another user's sid would capture/drive that user's
    //    live session. Scope against the AMBIENT actor the transport established (0713#001; identity
    //    input removed by admin-assistant-actor-identity — a `callerSid` parameter was itself a
    //    credential the caller could choose). Fail closed when there is no ambient actor.
    if (sid) {
        const targetSocket = ß.sid(sid); // the ß.sid proxy exposes .user_id directly (.data is a function)
        if (targetSocket) {
            const actor = ß.context.get()?.user_id ?? null;
            const targetUser = targetSocket.user_id ?? null;
            // Own socket or another socket/tab of the SAME authenticated user.
            if (actor !== null && targetUser === actor) return { ok: true, thread: ß.THREAD, sid };
            return { ok: false, error: "Socket " + sid + " is not among your connected clients (owned by another user)." };
        }
        // target sid does not resolve on THIS thread → fall through to cross-thread (MCP) discovery.
    }

    // 2. Cross-thread discovery — scoped to the requesting session's user.
    const { seeAll, userId, denied } = clientScope(session);
    if (denied) return { ok: false, error: "No session — cannot resolve a target client." };

    const byThread = await this.rpc.listSockets({ userId, seeAll });
    const candidates = [];
    for (const [thread, list] of Object.entries(byThread || {})) for (const c of list || []) candidates.push({ thread, ...c });

    if (sid) {
        const hit = candidates.find((c) => c.sid === sid);
        if (!hit) return { ok: false, error: "Socket " + sid + " is not among your connected clients (disconnected, or owned by another user).", candidates };
        return { ok: true, thread: hit.thread, sid };
    }

    if (candidates.length === 0) return { ok: false, error: "0 connected clients.", candidates };
    if (candidates.length === 1) return { ok: true, thread: candidates[0].thread, sid: candidates[0].sid };
    return { ok: false, error: "Multiple connected clients — pass an explicit sid from the candidate list.", candidates };
}
