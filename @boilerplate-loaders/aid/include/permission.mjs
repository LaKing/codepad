// @DOC The per-user aid permission contract: how an aid's `permission` export is normalized and the one decision whether an actor may use the aid.
/* @DOC
## Aid permission (`export const permission`)

An aid file declares which accounts may use it:

- `"authenticated"`: every active signed-in user. The aid's own gates still apply (collection permissions, own account).
- a permission key, or a non-empty array of keys: the actor needs at least one of them. Administrators get no implicit pass,
  so a list that admits them names `database-administration` itself.
- no declaration: administrators only (`database-administration`). This is the default deny.

A malformed declaration is reported by the loader and treated as no declaration, so it fails closed.
The loader attaches the result to the runner as `permission` and `permits(store)`. `store` is the actor's freshly
resolved context (`refreshAmbientActor`). Consumers: `@system-modules/mcp-server` `tools/list` and `tools/call`, and through
`permissionGate` (published on this loader's module context) its `prompts/*` and `resources/*` entries, which use the same vocabulary.
*/

export const AUTHENTICATED = "authenticated";
const ADMINISTRATOR = "database-administration";

// Returns { value } (null for "no declaration") or { error } for a malformed declaration.
export function normalizeAidPermission(declared) {
    if (declared === undefined) return { value: null };
    if (declared === AUTHENTICATED) return { value: AUTHENTICATED };
    const keys = typeof declared === "string" ? [declared] : declared;
    if (!Array.isArray(keys) || keys.length === 0 || keys.some((key) => typeof key !== "string" || key.trim() === "")) {
        return { error: 'permission must be "' + AUTHENTICATED + '", a permission key or a non-empty array of permission keys' };
    }
    return { value: Object.freeze([...new Set(keys)]) };
}

// The one decision. A store without an identity (anonymous, deleted or deactivated actor) is refused.
export function aidPermits(permission, store) {
    const user_id = store?.user_id;
    if (user_id === null || user_id === undefined || user_id === "") return false;
    const granted = store.permissions || {};
    if (permission === AUTHENTICATED) return true;
    if (permission === null || permission === undefined) return granted[ADMINISTRATOR] === true;
    return Array.isArray(permission) && permission.some((key) => granted[key] === true);
}

// The gate a runner carries: the normalized declaration and `permits(store)`. SYSTEM context is refused: no transport that
// consults it runs as SYSTEM, so a SYSTEM store here is an unexpected caller, not an authorization.
export function permissionGate(declared) {
    const { value = null, error = null } = normalizeAidPermission(declared);
    return { permission: value, error, permits: (store) => !ß.context.isSystem() && aidPermits(value, store) };
}
