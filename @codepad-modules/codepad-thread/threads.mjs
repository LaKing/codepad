// @DOC Thread configuration for the codepad and mcp threads
// codepad: servers role, "Ⓒ" prefix, port 443 (dev) / b.PORT||9001 (prod).
// mcp: servers role, "Ⓜ" prefix, TLS off, port 7900 (dev) / b.MCP_PORT||7901 (prod).
export default function (b) {
    let port = b.PORT || 9001;
    if (process.env.NODE_ENV !== "production") port = 443;
    let mcp_port = b.MCP_PORT || 7901;
    if (process.env.NODE_ENV !== "production") mcp_port = 7900;
    return {
        codepad: {
            logging_prefix: "Ⓒ",
            session_store: "fastify-session-sodium-crypto",
            build: {
                languages: { en: "English" },
            },
            roles: {
                servers: {
                    port,
                    build: "codepad",
                },
            },
        },
        mcp: {
            logging_prefix: "Ⓜ",
            // MCP pad tools proxy every live-state operation to the codepad thread over IPC.
            // Keeping a second 100k-entry file registry and watcher set here only doubles boot I/O.
            project_index: false,
            // Same non-mongo session store as the codepad thread: the session module's
            // DEFAULT is the MongoDB-backed store, and codepad runs standalone on hosts
            // without MongoDB (the driver's 30s server-selection timeout was killing the
            // thread post-ready with an unhandled rejection, exit 110).
            session_store: "fastify-session-sodium-crypto",
            roles: {
                servers: {
                    port: mcp_port,
                    build: null,
                    tls: false,
                },
            },
        },
    };
}
