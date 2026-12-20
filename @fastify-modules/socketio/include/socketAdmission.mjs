// @DOC The socket hook's merged answer, read by socketio.init: what the client is told, and whether the sid hook (channelio, handler loading) runs.
//
// Contract: an authenticator that admits a plain Socket.IO client (one that speaks no channelio) returns `sidHook: false`
// beside its own `true` key; Fox's device authenticator (socket.fox-device) is one. `false` and never `true`: admission
// is any `true` value in the merged answer, so the marker can never admit a socket by itself. It is a server-side
// instruction and is not sent to the client.
export function runsSidHook(authentication) {
    return authentication?.sidHook !== false;
}

export function clientAuthentication(authentication) {
    if (authentication === null || typeof authentication !== "object" || !Object.hasOwn(authentication, "sidHook")) return authentication;
    const { sidHook, ...rest } = authentication;
    void sidHook;
    return rest;
}
