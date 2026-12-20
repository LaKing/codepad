npm install @modelcontextprotocol/sdk
npm install zod
# import-smoke: subpath-only @modelcontextprotocol/sdk
#   1.25.x publishes exports["."] -> dist/esm/index.js, which is not in the package;
#   this module imports only server/mcp.js, server/streamableHttp.js and types.js.
