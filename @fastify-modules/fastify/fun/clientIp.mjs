// @DOC Canonical client-IP resolution — the single source of truth for "who is this connection?",
// shared by the HTTP surface (Fastify's own `request.ip`) and any non-HTTP surface that has to answer
// the same question, notably the Socket.IO connection handler.
//
// WHY THIS EXISTS: `X-Forwarded-For` is attacker-controlled. Any surface that reads it without
// checking who sent it lets a client name itself any address, which is an authentication bypass
// wherever an address confers authority (see IP-based authentication). Fastify already solves this
// for HTTP via `trustProxy`; every other surface must reach the SAME answer or the two disagree.
//
// A hand-written re-implementation cannot deliver that guarantee: Fastify's `trustProxy` is not just
// a list of addresses. It accepts a boolean, a hop COUNT, a comma-separated string, an array, CIDR
// blocks (`127.0.0.0/8`), named ranges (`loopback`, `linklocal`, `uniquelocal`) and custom
// predicates — and `false` trusts NOBODY while an empty list trusts nobody but still parses. So this
// delegates to `@fastify/proxy-addr`, the very library Fastify uses, and mirrors `getTrustProxyFn`
// from `fastify/lib/request.js` exactly, including returning the FURTHEST trusted hop
// (`all()[length - 1]`) rather than the nearest.
import proxyAddr from "@fastify/proxy-addr";

// Compiling a trust predicate parses CIDRs and range names, so memoize it. The config object is
// resolved once per process, so identity comparison is a sound cache key.
let cache = null;

// Mirrors fastify/lib/request.js getTrustProxyFn(). `null` means "trust every hop", which is how
// proxy-addr's all() interprets a falsy trust argument.
function trustProxyFn(tp) {
    if (typeof tp === "function") return tp;
    if (tp === true) return null;
    // Fastify 5.12 trusts nobody for a hop count: a count cannot tell a proxy from a direct client that sends enough hops.
    if (typeof tp === "number") return () => false;
    if (typeof tp === "string") return proxyAddr.compile(tp.split(",").map((it) => it.trim()));
    return proxyAddr.compile(tp);
}

// Strip the IPv4-mapped IPv6 prefix so "::ffff:127.0.0.1" and "127.0.0.1" compare equal downstream.
// This is the ONE intentional divergence from `request.ip`, which returns the mapped form verbatim:
// callers that compare against configured literals (IP-based authentication) need the bare form.
// The selected HOP is always identical — only its spelling differs — and `{ normalize: false }`
// returns Fastify's exact string, which is what the parity selftest asserts against.
function stripMapped(ip) {
    return typeof ip === "string" && ip.startsWith("::ffff:") ? ip.slice(7) : ip;
}

// Resolve the client address for a connection.
//   headers       — the request/handshake headers (needs `x-forwarded-for`)
//   remoteAddress — the address of the IMMEDIATE peer (the socket's own remote address)
//
// Returns the peer address unchanged whenever `trustProxy` is falsy, which is Fastify's behaviour for
// `trustProxy: false`: trust nobody, believe no header.
// `trustProxy` defaults to the configured value and exists as a parameter so the parity selftest can
// sweep every shape Fastify accepts against a real Fastify instance. `normalize: false` returns the
// address exactly as Fastify's `request.ip` would, which is what that comparison needs.
export default function clientIp({
    headers = {},
    remoteAddress = "",
    normalize = true,
    trustProxy = this?.config?.fastifyOptions?.trustProxy,
} = {}) {
    const tp = trustProxy;

    if (!cache || cache.tp !== tp) cache = { tp, enabled: Boolean(tp), trust: tp ? trustProxyFn(tp) : null };

    // trustProxy falsy → Fastify never decorates the request, and `ip` is the socket address.
    if (!cache.enabled) return normalize ? stripMapped(remoteAddress) : remoteAddress;

    const shim = { headers, socket: { remoteAddress } };
    let resolved;
    try {
        const addrs = proxyAddr.all(shim, cache.trust);
        resolved = addrs[addrs.length - 1];
    } catch {
        // A malformed header must never be able to throw its way past the caller into "no address".
        resolved = remoteAddress;
    }
    if (resolved === undefined) resolved = remoteAddress;

    return normalize ? stripMapped(resolved) : resolved;
}
