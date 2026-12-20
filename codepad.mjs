import path from "node:path";
import boilerplate from "./@boilerplate/starter.mjs";
// Standalone deploys run on the framework defaults (codepad 9001, mcp 7901 —
// see codepad-thread/threads.mjs). A development checkout coexisting with a
// live instance on the same host overrides via .env (PORT=443, MCP_PORT=7902).
// USERS_DIR relocates the users root (default <project root>/users, see
// @codepad-modules/basicauth/module.md); it is passed through ONLY when set,
// so an unset variable never overrides the default with undefined.
boilerplate({
    DEBUG: true,
    PORT: Number(process.env.PORT) || undefined,
    MCP_PORT: Number(process.env.MCP_PORT) || undefined,
    ...(process.env.USERS_DIR ? { USERS_DIR: path.resolve(process.env.USERS_DIR) } : {}),
});
