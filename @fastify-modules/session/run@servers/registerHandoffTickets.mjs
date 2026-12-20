// @DOC Set-once push of the handoff ticket store ({ issue, redeem }) into this module's `handoffTickets` holder (module@servers.mjs); called by login-continuity/run@servers/wireSession at boot step 2000.
// Set-once, as registerLoginContinuity: a second, different store stops the boot step; an identical repeat (a boot-step
// retry) is a no-op.
export default function registerHandoffTickets(provider) {
    if (typeof provider?.issue !== "function" || typeof provider?.redeem !== "function") throw new Error("session handoffTickets: a store with issue() and redeem() is required");
    if (this.handoffTickets.provider !== null && this.handoffTickets.provider !== provider) throw new Error("session handoffTickets is already wired to another store");
    this.handoffTickets.provider = provider;
}
