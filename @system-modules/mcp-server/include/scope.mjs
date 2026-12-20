// @DOC The MCP session's category ceiling: whether a tool, prompt or resource is within the categories the session's token or local config allows.
// Private to mcp-server: include/toolServer.mjs (tools) and include/surfaces.mjs (prompts, resources) use the same check,
// so a narrowed token cannot reach a surface outside its categories.

function scopesOf(entry) {
    const scopes = [];
    if (Array.isArray(entry.scope)) scopes.push(...entry.scope);
    else if (entry.scope) scopes.push(entry.scope);
    if (entry.category) scopes.push(entry.category);
    return [...new Set(scopes.filter(Boolean))];
}

// Scope check: wildcard sees all, scoped sessions check category/scope overlap.
// `session` is extra.authInfo (per-request), so this stays correct across sessions.
//
// NO SESSION ⇒ NOTHING. This used to answer `true` for a missing session, which
// made an unauthenticated dispatch the WIDEST caller on the transport — the exact
// inversion of the release profile. Every real request carries one: the `/mcp`
// route's preHandler rejects with 401 before the SDK is reached and otherwise sets
// `request.raw.auth` (the local validator's identity session, or the OAuth one), so
// this branch is reachable only when the session did not survive to the handler,
// which is a failure, not an authorization.
export function hasScope(entry, session) {
    if (!session) return false;
    if (session.permissions?.includes("*")) return true;
    const scopes = scopesOf(entry);
    if (scopes.length === 0) return false;
    return scopes.some((s) => session.permissions?.includes(s));
}
