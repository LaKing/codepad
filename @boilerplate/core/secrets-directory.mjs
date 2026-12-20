// @DOC Private instance credentials directory: SECRETS_DIR, or ./secrets relative to the process's working directory (the project root).
// Core, so the standalone credential tools (mcp-token.mjs, @installation-modules/mongodb/credentials.mjs,
// mongodb-connection.mjs) resolve the same directory as the running application, whose `ß.SECRETS` is
// computed from this by @boilerplate/thread.mjs unless the entry supplied one.
import path from "node:path";

export function secretsDirectory() {
    return path.resolve(process.env.SECRETS_DIR || "./secrets");
}
