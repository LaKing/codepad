// @DOC Private MCP origin registry: credential changes revoke old origins; revalidation proves current transport access, never effect authorization.
import { randomUUID } from "node:crypto";
import { ownsSession } from "./sessionOwner.mjs";
import { principalOutcome } from "./localAuth.mjs";

export function createSessionOrigins({ ttl, resolvePrincipal, now = Date.now }) {
    const origins = new Map();
    function exists(origin, actor) {
        const entry = origins.get(origin);
        if (!entry || entry.owner.actor !== actor) return false;
        if (now() - entry.lastActive <= ttl) return true;
        origins.delete(origin);
        return false;
    }
    function forget(entry) {
        if (entry) origins.delete(entry.origin);
    }
    function bind(entry, credential) {
        // A fresh token may continue the wire session, but cannot inherit pending
        // approvals. Missing evidence also revokes the previous origin.
        const next = typeof credential?.key === "string" && credential.key.length > 0 && credential.key.length <= 128 && typeof credential.revalidate === "function"
            ? Object.freeze({ key: credential.key, revalidate: credential.revalidate }) : null;
        if (origins.get(entry.origin) !== entry || entry.credential?.key !== next?.key) {
            forget(entry);
            entry.origin = randomUUID();
            origins.set(entry.origin, entry);
        }
        entry.credential = next;
    }
    async function revalidate(origin, actor) {
        if (!exists(origin, actor)) return null;
        const entry = origins.get(origin);
        const credential = entry.credential;
        const current = () => exists(origin, actor) && origins.get(origin) === entry;
        let accepted = false;
        try {
            if (!credential) return null;
            const session = await credential.revalidate();
            if (!current() || !ownsSession(entry, session)) return null;
            const principal = await resolvePrincipal(actor);
            if (!current() || !principalOutcome(principal, actor).ok) return null;
            // Principal resolution can yield; read the credential ceiling again.
            const fresh = await credential.revalidate();
            if (!current() || !ownsSession(entry, fresh)) return null;
            const categories = fresh.permissions;
            if (!Array.isArray(categories) || categories.length > 128 || categories.some((value) => typeof value !== "string" || value.length > 128)) return null;
            accepted = true;
            return Object.freeze({ actor, categories: Object.freeze([...categories]) });
        } catch {
            // Missing providers, lookup failures and revoked credentials all refuse.
            return null;
        } finally {
            // Once observed revoked, this origin cannot become valid again. A
            // later admitted request may obtain a new one, never revive this one.
            if (!accepted && origins.get(origin) === entry) origins.delete(origin);
        }
    }
    return Object.freeze({ bind, forget, exists, revalidate });
}
