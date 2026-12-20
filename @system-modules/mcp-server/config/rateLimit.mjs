// @DOC Remote MCP rate limit: the per-user and per-client sliding-window limits of POST /mcp for OAuth sessions, read from the instance's config/mcp-rate-limit.json.
/* @DOC
The limits protect the instance against a runaway external agent loop
(`include/rateLimit.mjs`, applied in `hooks@mcp/route.mcp.mjs`). One window of
`windowSeconds` counts the JSON-RPC messages of every POST /mcp of an OAuth
session, once under its user and once under its OAuth client. A request that
would exceed either limit is answered 429 with `Retry-After`. The bound local
principal (the operator's terminal) is not limited.

- `enabled`: `false` turns the limit off on this instance.
- `perUser`: messages per window for one user, across all their clients. Default 120 (2 per second).
- `perClient`: messages per window for one OAuth client, across all its users. Default 600.
- `windowSeconds`: the window length. Default 60.

The route reads the values on every request; a missing or invalid value uses its
default. The loader writes the file with the defaults on the first boot.
*/
import { DEFAULTS } from "../include/rateLimit.mjs";

export default function () {
    return {
        file: "mcp-rate-limit.json",
        defaults: { ...DEFAULTS },
    };
}
