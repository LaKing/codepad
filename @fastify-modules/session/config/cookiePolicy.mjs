// @DOC Declares the cookie-policy.json config file: sameSite mode and session lifetime in days
export default function () {
    return {
        file: "cookie-policy.json",
        defaults: {
            // "lax" for single-domain (subdomains are same-site, no CSRF token needed)
            // "none" for multi-domain (enables automatic CSRF double-submit cookie protection)
            sameSite: "lax",
            // Browser/session-store lifetime in days. Existing configs that do
            // not carry this key fall back to the same default in the session module.
            sessionMaxAgeDays: 30,
        },
    };
}
