// @DOC Pure admission decision for the local MCP transport: loopback, not proxied, local access enabled, a provisioned token BOUND to a principal, a principal provider present, and exactly one well-formed `Authorization: Bearer` header that matches in constant time. Loopback is never a credential and a credential never selects SYSTEM: the result names an ordinary user_id whose grants the transport re-resolves on every request.
import { createHash, timingSafeEqual } from "node:crypto";

const TOKEN_PATTERN = /^[a-f0-9]{64}$/;
const BEARER = /^Bearer ([A-Za-z0-9._~+/=-]+)$/;
const DEFAULT_CATEGORIES = ["basic", "data-read", "data-write", "ui-read", "system", "mcp"];
export const PRINCIPAL_NAME = "MCP local principal";
// Cross-user socket/client targeting is a separate power from database access:
// only this explicit grant on the principal enables it (never inferred).
export const TARGETING_PERMISSION = "user-impersonation";

function loopback(ip) {
    return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}

function authorizationHeaderCount(request) {
    const raw = request.raw?.rawHeaders;
    if (!Array.isArray(raw)) return request.headers?.authorization === undefined ? 0 : 1;
    let count = 0;
    for (let i = 0; i < raw.length; i += 2) if (String(raw[i]).toLowerCase() === "authorization") count++;
    return count;
}

function sameToken(presented, expected) {
    const a = createHash("sha256").update(presented).digest();
    const b = createHash("sha256").update(expected).digest();
    return timingSafeEqual(a, b);
}

// `binding` is the provisioned credential file content ({ token, user_id }) or
// undefined; `localAccess` is config/localAccess.mjs; `principalProvider` says
// whether a users/permissions capability exists to resolve the principal.
export function validateLocalRequest(request, { binding, localAccess = {}, principalProvider = true } = {}) {
    if (request.headers?.["boilerplate-host"]) return { valid: false, error: "Remote access requires OAuth authentication" };
    const clientIp = request.ip || request.socket?.remoteAddress;
    if (!loopback(clientIp)) return { valid: false, error: "Only local access is allowed" };
    if (localAccess.enabled === false) return { valid: false, error: "Local MCP access is disabled" };
    const token = binding?.token;
    if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) return { valid: false, error: "Local MCP access is not provisioned" };
    if (typeof binding.user_id !== "string" || binding.user_id.trim() === "") return { valid: false, error: "Local MCP token is not bound to a principal (run the mcp-principal migration)" };
    if (!principalProvider) return { valid: false, error: "Local MCP access is disabled: this deployment has no principal provider (users/permissions)" };
    const query = request.query || {};
    if (Object.hasOwn(query, "access_token") || Object.hasOwn(query, "token")) return { valid: false, error: "Credentials are accepted in the Authorization header only" };
    const count = authorizationHeaderCount(request);
    if (count !== 1) return { valid: false, error: count === 0 ? "Missing Authorization header" : "Ambiguous Authorization header" };
    const header = request.headers?.authorization;
    const match = typeof header === "string" ? BEARER.exec(header) : null;
    if (!match) return { valid: false, error: "Malformed Authorization header" };
    if (!sameToken(match[1], token)) return { valid: false, error: "Invalid local MCP token" };
    return {
        valid: true,
        principal: "local",
        session: {
            user_id: binding.user_id,
            user_name: PRINCIPAL_NAME,
            // The transport's CEILING on the exposed tool surface (categories);
            // the principal's real grants are re-resolved per request and per call.
            permissions: localAccess.permissions || [...DEFAULT_CATEGORIES],
        },
    };
}

// Called only after request admission. Retain a hash and actor, never the bearer
// or HTTP request. Loaded configuration is authoritative; disk rotation requires
// the documented MCP restart, which also destroys every origin.
export function localCredential(binding, readConfig) {
    const actor = binding.user_id;
    const hash = (token) => createHash("sha256").update(token).digest("hex");
    const fingerprint = hash(binding.token);
    return Object.freeze({
        key: "local:" + fingerprint,
        revalidate() {
            const { binding: current, localAccess = {}, principalProvider } = readConfig();
            if (principalProvider !== true || localAccess.enabled === false || current?.user_id !== actor) return null;
            if (typeof current.token !== "string" || !TOKEN_PATTERN.test(current.token) || hash(current.token) !== fingerprint) return null;
            return { user_id: actor, permissions: localAccess.permissions || [...DEFAULT_CATEGORIES] };
        },
    });
}

// The outcome of resolving the bound principal on a request: the fresh store the
// permissions module produced for `user_id`. Fail closed on anything but an
// active principal; never SYSTEM.
export function principalOutcome(store, expectedUserId) {
    if (!store || typeof store !== "object") return { ok: false, error: "Principal could not be resolved" };
    if (store.user_id === null || store.user_id === undefined || String(store.user_id) !== String(expectedUserId)) return { ok: false, error: "Bound principal is missing or inactive" };
    return { ok: true, targeting: Boolean(store.permissions && store.permissions[TARGETING_PERMISSION]) };
}
