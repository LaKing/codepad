// @DOC Set-once push of the login-continuity provider ({ reason, end }) into this module's `loginContinuity` holder (module@servers.mjs); called by login-continuity/run@servers/wireSession at boot step 2000.
// Set-once: a second, different provider is a programming error and stops the boot step. An identical
// repeat — a boot-step retry — is a no-op.
export default function registerLoginContinuity(provider) {
    if (typeof provider?.reason !== "function" || typeof provider?.end !== "function") throw new Error("session loginContinuity: a provider with reason() and end() is required");
    if (this.loginContinuity.provider !== null && this.loginContinuity.provider !== provider) throw new Error("session loginContinuity is already wired to another provider");
    this.loginContinuity.provider = provider;
}
