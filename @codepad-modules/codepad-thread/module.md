# codepad-thread - defines the codepad and mcp server threads

Declares two server threads: `codepad` (the editor web server) and `mcp` (the MCP endpoint).

## Contracts

- `codepad` thread: logging prefix `Ⓒ`, `session_store: "fastify-session-sodium-crypto"`, serves the `codepad` build. Port is `443` when `NODE_ENV !== "production"`, otherwise `PORT || 9001`.
- `mcp` thread: logging prefix `Ⓜ`, no build, `tls: false`, and `project_index: false`. Its pad tools proxy live state to the codepad thread over IPC, so it must not build a duplicate file registry or watcher set. Port is `7900` when `NODE_ENV !== "production"`, otherwise `MCP_PORT || 7901`.
