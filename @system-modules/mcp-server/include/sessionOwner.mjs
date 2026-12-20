// @DOC Bind an MCP transport session to its authenticated user and client, never to caller-supplied JSON-RPC arguments.
function identity(value) {
    return typeof value === "string" && value.length > 0 && value.length <= 512;
}

export function sessionOwner(session) {
    if (!identity(session?.user_id)) return null;
    const client = session.oauth_client_id;
    if (client !== undefined && !identity(client)) return null;
    return Object.freeze({ actor: session.user_id, client: client ?? null });
}

export function ownsSession(entry, session) {
    const owner = sessionOwner(session);
    return owner !== null && entry?.owner?.actor === owner.actor && entry.owner.client === owner.client;
}
