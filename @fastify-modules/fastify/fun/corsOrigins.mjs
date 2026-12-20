// @DOC Canonical CORS origin allowlist — the single source of truth shared by the HTTP
// CORS hook (fastify.cors) and the WebSocket CORS (socketio), so the two surfaces never
// diverge. Enumerates the apex host plus every servers-role thread subdomain, each at:
//   • the portless form  (browsers omit the default :443 from the Origin header),
//   • the explicit public port (ß.PUBLIC_PORT, default 443),
//   • the Vite dev-server origin (ß.VITE_PORT, default 9000).
// Both are per-instance values resolved once by the master, so co-hosted
// instances never allowlist each other.
// Native clients (e.g. the Fox app) send no Origin header and are unaffected by CORS.
// A thread that claims its own domains (`roles.servers.domains`) is a separate site outside this
// trust circle: it is left out here, and the proxy does not route it under the instance's domain.
export default function corsOrigins() {
    const port = ß.PUBLIC_PORT;
    const hosts = [ß.HOSTNAME];
    for (const thread of ß.thread.list()) {
        const servers = ß.thread(thread).roles?.servers;
        if (servers && !(Array.isArray(servers.domains) && servers.domains.length > 0)) hosts.push(thread + "." + ß.HOSTNAME);
    }
    const origins = [];
    for (const host of hosts) {
        origins.push("https://" + host); // portless (browser default on 443)
        origins.push("https://" + host + ":" + port); // explicit server port
        origins.push("https://" + host + ":" + ß.VITE_PORT); // Vite dev server
    }
    return [...new Set(origins)];
}
