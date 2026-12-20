// @DOC Set-once push of the session-binding provider ({ verify(session) → boolean }) into this module's `sessionBinding` holder (module@servers.mjs); called by the account store's boot step, before fastify listens at boot step 5000.
// Set-once: a second, different provider is a programming error and stops the boot step. An identical
// repeat — a boot-step retry — is a no-op.
export default function registerSessionBinding(provider) {
    if (typeof provider?.verify !== "function") throw new Error("session sessionBinding: a provider with verify() is required");
    if (this.sessionBinding.provider !== null && this.sessionBinding.provider !== provider) throw new Error("session sessionBinding is already wired to another provider");
    this.sessionBinding.provider = provider;
}
