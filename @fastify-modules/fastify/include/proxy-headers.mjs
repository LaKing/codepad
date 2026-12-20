// @DOC Trust rule for the proxy's boilerplate-* request headers: kept only on a connection whose peer is loopback (the instance's proxy, or a process on this host), stripped from every other connection.
//
// The peer is the socket's remote address, NOT request.ip: with trustProxy naming the loopback hop, request.ip is the
// client the proxy forwarded for (from X-Forwarded-For), so a request-ip test strips the headers from every proxied
// request of a remote visitor, and the thread falls back to the Host the proxy rewrote to its upstream (localhost:<port>).
// Sound as a trust boundary: the proxy overwrites both headers from what it saw (@fastify-modules/proxy
// include/forwarded-headers.mjs), so a client can never get its own value through it, and a direct hit on a thread port
// from outside the host has a non-loopback peer.
export const PROXY_HEADERS = ["boilerplate-host", "boilerplate-thread"];

export function isLoopbackPeer(address) {
    return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

export function stripUntrustedProxyHeaders(request) {
    if (isLoopbackPeer(request.socket?.remoteAddress ?? request.raw?.socket?.remoteAddress)) return;
    for (const name of PROXY_HEADERS) delete request.headers[name];
}
