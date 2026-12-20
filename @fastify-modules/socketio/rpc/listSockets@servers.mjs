// @DOC RPC: enumerate this thread's browser sockets (cross-thread discovery primitive)
/* @DOC
## listSockets — cross-thread browser-socket discovery

socket.io state is strictly per-thread (each `servers`-role thread owns its own
in-memory `ß.io`; there is no cross-thread/cluster adapter). A caller on one
thread — e.g. an aid running on the `mcp` thread — therefore cannot see the
browser sockets that are physically connected to the `admin`/`duma`/… threads.

This system RPC is the bridge: the aggregate accessor
`ß.rpc.socketio.listSockets({ userId, seeAll })` fans out to every `servers`-role
thread, each of which returns ONLY its own local sockets keyed by `[ß.THREAD]`
(the per-thread key avoids the shallow-merge collision the aggregate fanout would
otherwise cause). The result is `{ admin: [...], duma: [...], … }`.

Scope (decision: "only the session's user"):
- `seeAll: true`  → return every browser socket on this thread (trusted local
  operator — the MCP `local` session, which carries no real browser user_id).
- otherwise       → return only sockets whose `user_id === userId`.

Returns per socket: `{ sid, user_id, user_name, build, uri }`; `uri` is the page the tab
is on where the build tracks its route (adminpage does), otherwise `null`. Threads with no browser
clients (worker, or the build-less `mcp` thread itself) return an empty list.
*/

export const system = true;

export default async function listSockets({ userId, seeAll } = {}) {
    const sockets = (await ß?.io?.fetchSockets?.()) || [];
    const list = [];
    for (const socket of sockets) {
        const socket_user = socket.data?.user_id ?? null;
        if (!seeAll && String(socket_user) !== String(userId)) continue;
        list.push({
            sid: socket.id,
            user_id: socket_user,
            user_name: socket.data?.user_name ?? null,
            build: socket.data?.build ?? null,
            uri: socket.data?.uri ?? null,
        });
    }
    return { [ß.THREAD]: list };
}
