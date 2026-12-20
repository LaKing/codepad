// @DOC Module-lexical capture of the instance kind (deployment or ephemeral) declared by whatever started the instance — never by .env or the entry file
/* @DOC
## Instance kind

An instance is a **deployment** unless whatever STARTED it exported
`BOILERPLATE_INSTANCE=ephemeral` — a throwaway test instance with an empty
instance state, such as a devpanel test drive. The kind only lowers diagnostics
that a clean instance is expected to produce (a provisioned secret such as
`secrets/mcp-local-token.json` is missing: one notice instead of an error); it
grants nothing and changes no behaviour.

The guards are the unit-mode ones (`core/unit-mode.mjs`):

1. `@boilerplate/starter.sh` captures the starting environment's value into
   `BP_INSTANCE_KIND` before it sources `.env` (`@boilerplate/instance-kind.sh`),
   so a deployment's `.env` cannot declare itself ephemeral and silence itself.
2. This module reads it at its own evaluation time, before any entry statement;
   the master writes the result back into `process.env.BP_INSTANCE_KIND` before
   it forks, and `ß.EPHEMERAL_INSTANCE` answers from that.

Absent, empty or any other value ⇒ `deployment` (fail loud). Started with a bare
`node <entry>.mjs` there is no `BP_INSTANCE_KIND`, so the invoking shell's
`BOILERPLATE_INSTANCE` is read instead.
*/

// Only the exact spelling counts: a near miss must not quietly lower a deployment's diagnostics.
export function normalizeInstanceKind(value) {
    return value === "ephemeral" ? "ephemeral" : "deployment";
}

// Entry-config keys that could otherwise pre-assign the published constant (the core-loader skips a ß.*.mjs
// file whose property is already set). Stripped at both assign sites, as unit mode's MODE_KEYS.
export const INSTANCE_KEYS = ["EPHEMERAL_INSTANCE"];

const captured = process.env.BP_INSTANCE_KIND !== undefined ? process.env.BP_INSTANCE_KIND : process.env.BOILERPLATE_INSTANCE;

// Frozen at module evaluation — see the header. Do not turn this into a getter.
const INSTANCE_KIND = normalizeInstanceKind(captured);

export default INSTANCE_KIND;
