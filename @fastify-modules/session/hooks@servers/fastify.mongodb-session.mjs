// @DOC MongoDB-backed session storage for Fastify
import fastifyCookie from "@fastify/cookie";
import fastifySession from "@fastify/session";
import MongoStore from "connect-mongo";
import { sessionCookieDomain } from "../include/applicationDomains.mjs";

// punycode deprecation warning
//https://github.com/jsdom/tr46/issues/63

export const index = 110;

const DEFAULT_SESSION_MAX_AGE_DAYS = 30;
const MIN_SESSION_MAX_AGE_DAYS = 2;
const DAY_MS = 24 * 60 * 60 * 1000;

function configuredSessionMaxAge(cookiePolicy = {}) {
    const days = Number(cookiePolicy.sessionMaxAgeDays);
    const safeDays = Number.isFinite(days) && days > 0
        ? Math.max(days, MIN_SESSION_MAX_AGE_DAYS)
        : DEFAULT_SESSION_MAX_AGE_DAYS;
    return safeDays * DAY_MS;
}

function storeGet(store, sid) {
    return new Promise((resolve) => {
        store.get(sid, (err, session) => resolve(err ? null : session || null));
    });
}

function normalizeCookieDomain(domain) {
    return String(domain || "").replace(/^\./, "").toLowerCase();
}

function cleanupDomains(domains, currentDomain) {
    const current = normalizeCookieDomain(currentDomain);
    const seen = new Set();
    const result = [];

    for (const domain of domains) {
        if (domain === undefined) continue;

        if (domain === null) {
            if (seen.has("__host_only__")) continue;
            seen.add("__host_only__");
            result.push(null);
            continue;
        }

        const normalized = normalizeCookieDomain(domain);
        if (!normalized) continue;
        if (normalized === current) continue;
        if (seen.has(normalized)) continue;

        seen.add(normalized);
        result.push(normalized);
    }

    return result;
}

export default async function ({ fastify }) {
    if (ß.USE_SESSION_STORE !== "fastify-mongo-store") return;
    const secret = this.secret;

    await fastify.register(fastifyCookie, { secret });

    // The session COOKIE carries instance identity (ß.SESSION_COOKIE_NAME =
    // ß.STARTER + ß.INSTANCE_TAG); the session COLLECTION below keeps the bare
    // ß.STARTER name. Each instance has its own mongod, so tagging the
    // collection would buy nothing and would invalidate every live session.
    const COOKIE_NAME = ß.SESSION_COOKIE_NAME;

    const store = MongoStore.create({
        mongoUrl: ß.connectionURL,
        dbName: "__fastify_sessions",
        collectionName: ß.STARTER,
    });
    // module@servers.mjs storedSession reads through this store (login-domains' handoff redemption).
    this.sessionStore.store = store;

    // Deterministic duplicate-cookie selection.
    //
    // fastify-cookie parses the Cookie header with the `cookie` package,
    // which keeps a single value per name based on iteration order — when
    // the browser sends multiple cookies with the same name from different
    // (domain, path) scopes, the "winner" has no relation to which one is
    // a live signed session. The first-occurrence pick can land on a
    // stale/invalidly-signed leftover, and session lookup then silently
    // fails: user appears logged in to themselves, every request hits the
    // anonymous branch.
    //
    // This hook is registered AFTER fastify-cookie (so request.cookies and
    // request.unsignCookie are available) but BEFORE fastify-session
    // registers below — hooks of the same type fire in registration order,
    // so fastify-session's onRequest will see the value we override here.
    //
    // For each `${COOKIE_NAME}=` entry on the raw Cookie header, we try
    // request.unsignCookie(value), then check the Mongo-backed session. A
    // signed cookie that points at an authenticated session wins; otherwise
    // prefer any live stored session before falling back to the first signed
    // value. Signature-only selection is not enough because old anonymous
    // cookies can still be validly signed and would otherwise mask the real
    // logged-in session.
    //
    // The cleanup hook below still applies: this hook makes the inbound
    // pick correct on the current request, the cleanup hook tells the
    // browser to drop the stale duplicates so future requests don't need
    // either mechanism.
    fastify.addHook("onRequest", async (request) => {
        const raw = request.headers.cookie || "";
        const prefix = COOKIE_NAME + "=";
        const dupes = raw.split(/;\s*/).filter((c) => c.startsWith(prefix));
        if (dupes.length <= 1) return;

        const candidates = [];
        for (const entry of dupes) {
            let value = entry.slice(prefix.length);
            try { value = decodeURIComponent(value); } catch (_) { void _; }
            const result = request.unsignCookie(value);
            if (result?.valid) {
                const session = await storeGet(store, result.value);
                candidates.push({ value, session });
                if (session?.user_id) {
                    request.cookies[COOKIE_NAME] = value;
                    return;
                }
            }
        }

        const existing = candidates.find((candidate) => candidate.session);
        if (existing) {
            request.cookies[COOKIE_NAME] = existing.value;
            return;
        }

        if (candidates[0]) request.cookies[COOKIE_NAME] = candidates[0].value;
    });

    const sameSite = this.config?.cookiePolicy?.sameSite || "lax";
    const maxAge = configuredSessionMaxAge(this.config?.cookiePolicy);

    const cookie = {
        maxAge,
        secure: true, // Requires HTTPS (which you have enabled)
        path: "/",
        domain: `.${ß.HOSTNAME}`, // Allow sharing between subdomains
        sameSite, // "lax" for single-domain, "none" for multi-domain (CSRF hook activates automatically)
        httpOnly: true,
    };

    // The same Domain rule as the onRequest hook below, applied once more right before the plugin writes the cookie: a
    // regenerate() during the request builds a fresh cookie from the shared options (Domain `.${ß.HOSTNAME}`). Added before
    // the plugin is registered, so Fastify runs it before the plugin's own onSend.
    fastify.addHook("onSend", async (request) => {
        if (!request.session?.cookie) return;
        request.session.cookie.domain = sessionCookieDomain(request.headers["boilerplate-host"] || request.headers.host);
    });

    await fastify.register(fastifySession, {
        cookieName: COOKIE_NAME,
        secret,
        proxy: true,
        cookie,
        store,
        // saveUninitialized:false (issue #056) — an anonymous, never-modified
        // session must NOT mint a persisted 30-day store row: every cookieless
        // request (crawlers, health-checks, curl) would otherwise insert one,
        // an unbounded unauthenticated write-amplification. Login flows write
        // `user_id` (isModified()→true) so real sessions are still persisted,
        // and `rolling:true` still refreshes their cookie. The "auth succeeded
        // but next request anonymous" loop this flag once papered over is now
        // owned by the deterministic duplicate-cookie onRequest/onSend hooks
        // below, so the workaround is no longer load-bearing.
        saveUninitialized: false,
        rolling: true,
    });

    // Existing sessions carry their originalMaxAge inside the stored cookie
    // snapshot. Bring them onto the current policy on the next request so a
    // lifetime increase does not require everyone to log in again first.
    fastify.addHook("onRequest", async (request) => {
        if (!request.session?.options) return;
        if (request.session.cookie?.originalMaxAge === maxAge) return;
        request.session.options({ maxAge });
    });

    // The cookie's Domain for this request's host: `.${ß.HOSTNAME}` on the instance's domain, host-only on an
    // application domain (include/applicationDomains.mjs). Set on every request because @fastify/session rebuilds the
    // cookie from the stored record or from the shared options (the maxAge resync above does the latter), so a session
    // first saved on one domain would otherwise answer the other with a Domain the browser refuses. The host is the
    // proxy's boilerplate-host (stripped from non-loopback requests by the fastify module), else the Host header; an
    // unknown host keeps the instance domain. Must stay after the resync hook.
    fastify.addHook("onRequest", async (request) => {
        if (!request.session?.cookie) return;
        request.session.cookie.domain = sessionCookieDomain(request.headers["boilerplate-host"] || request.headers.host);
    });

    // Stale duplicate-cookie cleanup (response side).
    //
    // The deterministic selection hook above ensures the *current* request
    // is processed against the correct (validly signed) cookie. This hook
    // closes the loop on the browser side: when we see more than one
    // cookieName= entry on the inbound Cookie header, append Max-Age=0
    // clears for every plausible (domain, path) pair the legacy cookies
    // could be at, EXCEPT our own current shared scope (clearing that would
    // erase the freshly-set cookie too). Cookie identity is (name, domain,
    // path); HttpOnly/Secure/SameSite are not part of identity so we don't
    // vary them. Leading dots on Domain are ignored by browsers, so
    // `example.com` and `.example.com` must be treated as the same scope.
    //
    // Incident-recovery. Once the legacy cookies are flushed from active
    // browsers this hook becomes a no-op (dupes.length <= 1 short-circuit),
    // and the deterministic-selection hook above also becomes a no-op.
    //
    // Hook is registered AFTER fastify.register(fastifySession, ...) so it
    // runs AFTER fastify-session's own onSend (hooks fire in registration
    // order). That way we extend the response cookies fastify-session set,
    // we don't precede them.
    const parentDomainParts = ß.HOSTNAME.split(".");
    const parentDomain = parentDomainParts.length >= 2
        ? "." + parentDomainParts.slice(-2).join(".")
        : null;

    fastify.addHook("onSend", async (request, reply) => {
        // On an application domain the live cookie is host-only, the one scope the clears below include: the cleanup
        // would erase it. Legacy duplicates belong to the instance's own domain only.
        if (sessionCookieDomain(request.headers["boilerplate-host"] || request.headers.host) === null) return;
        const cookieHdr = request.headers.cookie || "";
        const dupes = cookieHdr.split(";").map(c => c.trim()).filter(c => c.startsWith(COOKIE_NAME + "="));
        if (dupes.length <= 1) return;
        const existing = reply.getHeader("set-cookie");
        const list = existing ? (Array.isArray(existing) ? [...existing] : [String(existing)]) : [];

        const candidateDomains = cleanupDomains([
            null,                                       // host-only (no Domain attribute)
            ß.HOSTNAME,
            `${ß.thread.persona()}.${ß.HOSTNAME}`,
            `.${ß.thread.persona()}.${ß.HOSTNAME}`,
            ...ß.thread.list().filter(name => ß.thread(name)?.roles?.servers).map(name => name + "." + ß.HOSTNAME),
            parentDomain,
            parentDomain?.slice(1),
        ], ß.HOSTNAME);

        const candidatePaths = ["/", "/login", "/profile", "/local-login.json", "/google-login.json", "/session.json"];

        for (const domain of candidateDomains) {
            for (const path of candidatePaths) {
                const parts = [`${COOKIE_NAME}=`, `Path=${path}`, "Max-Age=0", "HttpOnly", "Secure", "SameSite=Lax"];
                if (domain) parts.splice(1, 0, `Domain=${domain}`);
                list.push(parts.join("; "));
            }
        }
        reply.header("set-cookie", list);
    });
}
