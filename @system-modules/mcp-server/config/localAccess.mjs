// @DOC Local MCP access policy. Localhost is trusted, but not wildcard-scoped by default; the bound local principal's writes are supervised by the operator's own terminal, always.
/* @DOC
`permissions` IS the declared operator allowlist for the local (localhost,
non-proxied) MCP transport — surface 7 of the release shipping grant profile.
It is pinned by `selftest@mcp/release-profile-mcp.mjs`: widening it is a code
change plus a failing test, not a quiet edit.

`ui`, `custom` and `seed-write` were removed with the v1 release profile. They
are not merely unused categories: browser driving, custom vmFunction aids and
seed authoring (issue #039's category) have no registered aid identity at all
any more (`@boilerplate/core/aid-release-profile.mjs`), so listing them here
would advertise a surface that no longer exists. Seed capture is retained on the
CLI (`document-seeder` run/writeSeedDocument + run/applySeedFile) and snapshot
capture on `ui-snapshots` rpc/captureOnThread — operator surfaces, not grant
surfaces.

## Writes need no setting

There is NO supervision switch here, by owner decision (2026-09-30): the bound
local principal is an operator's own agent harness (Claude Code, Codex) running
on this host as the runtime user, on every application, instance and
deployment. The MCP boundary therefore always runs the risk gate for that
principal and mints the confirmed record itself
(`include/operatorSupervision.mjs`); `enabled` and `permissions` remain the only
knobs. An instance file carrying a leftover `supervision` key is ignored.

The remote (OAuth) transport is a separate surface owned by the optional
`mcp-remote` module: `ß.ENABLE_MCP_REMOTE` follows only the instance's
`config/mcp-remote.json`, pinned by `mcp-remote/selftest@mcp/remote-access-live.mjs`.
*/
export default function () {
    return {
        file: "mcp-local-access.json",
        defaults: {
            enabled: true,
            permissions: ["basic", "data-read", "data-write", "ui-read", "system", "mcp"],
        },
    };
}
