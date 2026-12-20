// @DOC The per-user and per-client sliding-window rate limit of POST /mcp for OAuth sessions: an exact sliding log per key, the effective limits from config/mcp-rate-limit.json and the 429 answer.
//
// Mechanism: hooks@mcp/route.mcp.mjs creates ONE limiter per mcp thread and calls `admit` in its preHandler after the
// credential is validated and before the principal is resolved, for OAuth sessions only (the bound local principal is
// the operator's terminal and is not limited). State is the limiter's own Map: nothing else writes it, and a thread
// restart starts every window empty.
// Decisions: a refused request is not counted, so a client that waits for Retry-After gets in again. A JSON-RPC batch
// counts each of its messages: where the SDK transport accepts an array body, one POST would otherwise carry any number
// of tools/call messages for one unit. Counting per message is correct whether or not the installed SDK version does. `first` marks the first refusal of a key in a window, so the caller
// records a burst once instead of once per refused request.

export const DEFAULTS = Object.freeze({ enabled: true, windowSeconds: 60, perUser: 120, perClient: 600 });

// Keys are swept when this many admissions have run since the last sweep.
const SWEEP_EVERY = 1000;

const positive = (v, fallback) => (Number.isInteger(v) && v > 0 ? v : fallback);

// The effective limits: a missing or invalid value uses its default, key by key.
export function limitsOf(config) {
    const c = config !== null && typeof config === "object" ? config : {};
    return {
        enabled: c.enabled !== false,
        windowMs: positive(c.windowSeconds, DEFAULTS.windowSeconds) * 1000,
        perUser: positive(c.perUser, DEFAULTS.perUser),
        perClient: positive(c.perClient, DEFAULTS.perClient),
    };
}

// The number of JSON-RPC messages a POST body carries.
export function messageCount(body) {
    return Array.isArray(body) ? Math.max(1, body.length) : 1;
}

// The first tools/call message of a body, for the audit row of a refused burst; null when it carries none.
export function toolCallOf(body) {
    const message = (Array.isArray(body) ? body : [body]).find((m) => m?.method === "tools/call");
    return message ? { tool: typeof message.params?.name === "string" ? message.params.name : null, parameters: message.params?.arguments } : null;
}

export function createRateLimiter({ now = Date.now } = {}) {
    const logs = new Map(); // key → { stamps: ascending admission times, refusedAt: time of the first refusal of the window }
    let sinceSweep = 0;

    function current(key, windowMs, t) {
        const entry = logs.get(key);
        if (!entry) return null;
        while (entry.stamps.length > 0 && entry.stamps[0] <= t - windowMs) entry.stamps.shift();
        if (entry.refusedAt !== null && entry.refusedAt <= t - windowMs) entry.refusedAt = null;
        if (entry.stamps.length > 0 || entry.refusedAt !== null) return entry;
        logs.delete(key);
        return null;
    }

    // `scopes`: [{ key, limit, scope }]. Records `cost` stamps under every key, or none when one key is full.
    function take(scopes, { windowMs, cost = 1 }) {
        const t = now();
        if (++sinceSweep >= SWEEP_EVERY) {
            sinceSweep = 0;
            for (const key of [...logs.keys()]) current(key, windowMs, t);
        }
        let refusal = null;
        for (const { key, limit, scope } of scopes) {
            const entry = current(key, windowMs, t);
            const stamps = entry ? entry.stamps : [];
            if (stamps.length + cost <= limit) continue;
            // The stamp whose expiry frees enough room for `cost`; a batch larger than the limit waits a whole window.
            const freeing = cost > limit ? t : stamps[stamps.length + cost - limit - 1];
            const retryAfter = Math.max(1, Math.ceil((freeing + windowMs - t) / 1000));
            const held = entry || { stamps: [], refusedAt: null };
            const first = held.refusedAt === null;
            if (first) held.refusedAt = t;
            logs.set(key, held);
            if (refusal === null || retryAfter > refusal.retryAfter) refusal = { ok: false, scope, retryAfter, first: first || refusal?.first === true };
            else if (first) refusal.first = true;
        }
        if (refusal) return refusal;
        for (const { key } of scopes) {
            const entry = logs.get(key) || { stamps: [], refusedAt: null };
            for (let i = 0; i < cost; i++) entry.stamps.push(t);
            logs.set(key, entry);
        }
        return { ok: true };
    }

    return {
        take,
        // One POST /mcp of an OAuth session: null when admitted, else the refusal with its JSON-RPC message.
        admit({ user, client, body, config }) {
            const limits = limitsOf(config);
            if (!limits.enabled) return null;
            const scopes = [
                { key: "user:" + user, limit: limits.perUser, scope: "user" },
                { key: "client:" + client, limit: limits.perClient, scope: "client" },
            ];
            const verdict = take(scopes, { windowMs: limits.windowMs, cost: messageCount(body) });
            if (verdict.ok) return null;
            return { ...verdict, message: "Rate limit exceeded (per " + verdict.scope + "): retry after " + verdict.retryAfter + " s" };
        },
        size: () => logs.size,
    };
}
