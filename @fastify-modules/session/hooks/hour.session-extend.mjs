// @DOC Hourly: extend the session expiration of active users. Session owns the schedule/policy and
// fires the `extendActiveSessions` hook; the transport that knows the live connections (socketio)
// answers it. This replaces a direct `ß.io.fetchSockets()` reach — so session no longer depends UP on
// socketio, breaking the session <-> socketio cycle (the socketio half lives in
// socketio/hooks@servers/extendActiveSessions.mjs).

export default async function () {
    await ß.hooks.extendActiveSessions?.();
}
