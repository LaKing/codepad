// @DOC Extend the session of every active socket connection. Subscribed to the `extendActiveSessions`
// hook (fired hourly by session/hooks/hour.session-extend). Iterates THIS transport's live sockets and
// calls each socket's own touchSession (wired on at connect time) — using socketio's own ß.io, so no
// cross-module edge back to session. This is the socketio half of the session/socketio inversion: the
// socket enumeration lives where the sockets do, the hourly policy stays in session.

export default async function extendActiveSessions() {
    if (!ß.io) return;

    const sockets = await ß.io.fetchSockets();
    let extended = 0;

    for (const socket of sockets) {
        if (!socket.data.user_id) continue;
        if (!socket.data.touchSession) continue;

        const ok = await socket.data.touchSession();
        if (ok) extended++;
    }

    if (extended > 0) this.log(`Extended ${extended} session(s)`);
}
