// @DOC True only when whatever started this instance declared BOILERPLATE_INSTANCE=ephemeral (a throwaway test instance); every deployment answers false
// One authority, as ß.DEV: @boilerplate/core/instance-kind.mjs captures the declaration before .env and before any
// entry statement, and the master canonicalises it into process.env.BP_INSTANCE_KIND before it forks. Entry
// EPHEMERAL_INSTANCE keys are stripped at both assign sites, so nothing else is consulted here.
export default () => process.env.BP_INSTANCE_KIND === "ephemeral";
