// @DOC Returns true if this instance runs in development mode
// Mode is per-INSTANCE and its sole authority is the unit's NODE_ENV, captured in
// @boilerplate/core/unit-mode.mjs before any entry file runs and canonicalised into
// process.env.NODE_ENV by the master before it forks. Entry PROD/DEV/MODE keys are
// stripped at both assign sites, so there is nothing else to consult here.
export default () => process.env.NODE_ENV !== "production";
