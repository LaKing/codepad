// @DOC Application domains of the instance: the whole-domain claims of the threads that declare `roles.servers.domainLogin: true` — hostnames that log in through the instance's login thread and carry its session under a host-only cookie — and the session cookie Domain a request host gets.
//
// A plain claim (`roles.servers.domains` without domainLogin) stays cookie-less: an XSS on such a site must not act with
// the visitor's application rights (@fastify-modules/proxy include/host-routing.mjs). domainLogin is the explicit opt-in
// that a thread's own domain is an application, trusted like the instance's subdomains. Read from the live thread
// definitions, so every thread answers the same; the proxy routes the hostnames as claims, nothing changes there.
// Published to other modules as fun/applicationDomains, fun/sessionCookieDomain and fun/applicationDomainOf.

// Lowercase, without port and trailing root dot, as the proxy normalises a Host (proxy include/host-routing.mjs).
export function normalizeHost(host) {
    const h = String(host || "").toLowerCase();
    const bare = h.startsWith("[") ? h.slice(0, h.indexOf("]") + 1) : h.split(":")[0];
    return bare.replace(/\.$/, "");
}

// Map hostname → thread. A hostname is an application domain only when the thread the proxy routes it to declares
// domainLogin: the claims are resolved as the proxy's buildDomainMap does (thread names in localeCompare order, the
// first claimant wins), so a host claimed by a plain thread and a domainLogin thread stays the plain, cookie-less claim.
export function applicationDomains(threads = ß.thread.list(), threadOf = (name) => ß.thread(name)) {
    const map = new Map();
    const claimed = new Set();
    for (const name of [...threads].sort((a, b) => String(a).localeCompare(String(b)))) {
        const servers = threadOf(name)?.roles?.servers;
        if (!servers || !Array.isArray(servers.domains)) continue;
        for (const domain of servers.domains) {
            const key = normalizeHost(domain);
            if (!key || claimed.has(key)) continue;
            claimed.add(key);
            if (servers.domainLogin === true) map.set(key, name);
        }
    }
    return map;
}

// `.${ß.HOSTNAME}` on the instance's own domain (shared by its subdomains), null (host-only) on an application domain.
// Any other host gets the instance domain, exactly as before, so an unvalidated Host never selects a Domain.
// @fastify/session rebuilds the cookie from the stored record (or from the options shared by all requests), so the
// session hooks set this on request.session.cookie on every request, never through session.options().
export function sessionCookieDomain(host, domains = applicationDomains()) {
    return domains.has(normalizeHost(host)) ? null : `.${ß.HOSTNAME}`;
}

// The application domain an absolute https URL points at, or null: the only targets the login thread hands a session
// to. Anything else (another host, http:, credentials in the URL, a relative or malformed URL) is null.
export function applicationDomainOf(url, domains = applicationDomains()) {
    let parsed;
    try {
        parsed = new URL(String(url || ""));
    } catch {
        return null;
    }
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
    const host = normalizeHost(parsed.host);
    return domains.has(host) ? host : null;
}
