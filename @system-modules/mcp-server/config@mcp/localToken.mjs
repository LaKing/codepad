// @DOC Declares secrets/mcp-local-token.json — the application-administrator credential every local MCP request must present. Required, no defaults, mcp thread only: a missing or invalid file disables local admission (failure: skip) instead of creating a blueprint.
/* @DOC
This is NOT an ordinary login token, and it does not select SYSTEM: the file
also carries `user_id`, the dedicated service account (group `mcp-local`,
grant `database-administration`) the transport acts as. Every request
re-resolves that account's grants; a token without a binding, or bound to a
missing or inactive account, is refused. The release-profile allowlist
(config/localAccess.mjs) stays a ceiling on the exposed tool surface. It is provisioned explicitly by
`tooling/mcp-token.mjs provision` (creates one only when absent or invalid,
preserves a valid one) and rotated by `tooling/mcp-token.mjs rotate` followed
by an MCP-thread restart, which closes every existing session.

A missing file is reported once, by the mcp thread (the only consumer, hence
`config@mcp/`): an error on a deployment, a notice on an instance started with
`BOILERPLATE_INSTANCE=ephemeral` (`ß.EPHEMERAL_INSTANCE`, a throwaway test
instance whose empty state never holds a provisioned token). The kind comes
from whatever started the instance, never from the instance's own files: no
file-based signal tells a clean test instance from a deployment that lost its
token, and a deployment must stay loud. A present but unreadable or invalid
file is an error on every instance.

Boundary: the file is owner-only (0600) but every process running as the
runtime account — including sibling instances on the same UID — can read it.
The token authenticates callers without the credential and prevents accidental
cross-instance access; isolation against a compromised sibling on the same UID
requires separate runtime identities (audit 461).
*/
export const TOKEN_PATTERN = /^[a-f0-9]{64}$/;
export const FILE = "mcp-local-token.json";

const PROVISION = "node @boilerplate/tooling/mcp-token.mjs provision, then cli.sh @mcp mcp-principal create and restart the mcp thread";

export default function () {
    const ephemeral = ß.EPHEMERAL_INSTANCE === true;
    return {
        secret: true,
        required: true,
        failure: "skip",
        file: FILE,
        absent: ephemeral ? "notice" : "error",
        hint: (ephemeral ? "ephemeral instance, " : "") + "local MCP admission is off until provisioned: " + PROVISION,
        // A token without a principal binding (`user_id`) is refused by the
        // transport (fail closed); it is not a valid provisioned credential.
        validate: (value) => value !== null && typeof value === "object" && !Array.isArray(value) && TOKEN_PATTERN.test(value.token),
    };
}
