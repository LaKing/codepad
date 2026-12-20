// @DOC Module-lexical capture of the unit-declared run mode — the one channel an entry file cannot get in front of
/* @DOC
## Unit mode capture

The run mode of an instance is declared by whatever STARTED it — the systemd
unit (`Environment=NODE_ENV=…`, written by `@boilerplate/install.sh`) or the
operator's shell. It is a property of the INSTANCE, never of the entry file:
one entry file (`D250.mjs`) is shared by every instance of that application,
so it cannot carry a per-instance decision.

Two guards make that hold:

1. `@boilerplate/starter.sh` copies the incoming `NODE_ENV` into
   `BP_UNIT_MODE` **before** it sources `.env`. `.env` stays the per-instance
   channel for everything else (`NODE_BIN`, …) but
   cannot re-mode the unit.
2. This module captures that value in module-lexical state at ITS OWN
   evaluation time. ESM evaluates an imported module's top level before the
   importing module's body, and `@boilerplate/starter.mjs` imports this file —
   so the capture precedes every statement of every entry file. An entry
   assigning `process.env.NODE_ENV` (which every live entry does) or
   `process.env.BP_UNIT_MODE` mutates a value that has already been read.

Absent or unrecognised ⇒ `development`, unchanged from the framework's
long-standing default. Entry `PROD`/`DEV`/`MODE` initializational keys are
stripped in the master and ignored — never fatal, so no existing entry file
becomes a boot failure.

Started with a bare `node <entry>.mjs` (no `starter.sh`) there is no
`BP_UNIT_MODE`, so the ambient `NODE_ENV` of the invoking shell is captured
instead — still the starting environment's declaration, never the entry's.
*/

// The one recognised production spelling. Anything else — including an empty
// or absent value — is development.
export function normalizeMode(value) {
    return String(value === undefined || value === null ? "" : value).trim() === "production" ? "production" : "development";
}

// Entry-config keys that used to be able to declare a mode. They are stripped
// (not rejected) wherever an entry's initializationals are assigned.
export const MODE_KEYS = ["PROD", "DEV", "MODE"];

const captured = process.env.BP_UNIT_MODE !== undefined ? process.env.BP_UNIT_MODE : process.env.NODE_ENV;

// Frozen at module evaluation — see the header. Do not turn this into a getter.
const UNIT_MODE = normalizeMode(captured);

export default UNIT_MODE;

// The mode a forked thread's kernel gates on: the master wrote UNIT_MODE into process.env.NODE_ENV before the
// fork (starter.mjs), and ß.DEV / ß.PROD answer from that same variable (@boilerplate-general/
// environmental-constants). The kernel asks here and not those constants, because it gates @dev/@prod modules,
// module files and directories while @boilerplate-general is still loading: a module that sorts before
// environmental-constants would see neither constant and load in no mode at all.
export function threadMode() {
    return normalizeMode(process.env.NODE_ENV);
}
