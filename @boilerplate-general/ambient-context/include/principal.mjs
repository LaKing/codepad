// @DOC The declared non-user principal: the operator or job a userless write is attributed to, for one runAsSystem invocation
//
// Decision: declared, never guessed. `runAsSystem(fn, { principal: { kind, name, run } })` is the only way in; nothing
// derives a principal from a thread, a timer or an OS account by itself (the CLI passes the OS account explicitly).
// Only an object minted HERE counts: `live(value)` answers true for a principal in the module-private LIVE set, and an
// arbitrary `principal` key put on a store by `ß.context.run({ principal: … })` is no principal for any reader.
// Mechanism: the principal rides the identity store (`ß.context().principal`) exactly as a user's `user_id` does — into
// `ß.context.run({ ...ß.context() })` copies and into `runAsSystem(fn, { actor: true })`, nowhere else. A separate
// AsyncLocalStorage (DECLARED) remembers the declaration itself, so a second declaration anywhere inside the invocation —
// even behind a plain runAsSystem that dropped the store key — is refused with PrincipalAlreadyDeclaredError.
// Lifetime: only the declaring runAsSystem can end a principal (the ender never leaves this file), in a finally once fn
// settles. AsyncLocalStorage follows timers and continuations (module.md), so a detached callback still SEES the
// object; `live()` is how every reader (database run/operation.mjs dispatch, user-activity-log) tells that the
// invocation is over. An ended principal is no principal: its writes are skipped like any userless write, and a new
// declaration is allowed there. `failures` stays readable after the end: the CLI reads it to choose its exit status.
import { AsyncLocalStorage } from "node:async_hooks";

export class PrincipalAlreadyDeclaredError extends Error {
    constructor(active) {
        super("a principal is already declared for this invocation: " + active.kind + ":" + active.name + " (run " + active.run + ")");
        this.name = "PrincipalAlreadyDeclaredError";
    }
}

const KINDS = new Set(["operator", "job"]);

export function createPrincipals() {
    const DECLARED = new AsyncLocalStorage({ name: "ß.context.principal" });
    // Minted and not yet ended. A WeakSet: membership is the brand, and leaving it is the end.
    const LIVE = new WeakSet();

    const live = (value) => value !== null && typeof value === "object" && LIVE.has(value);

    function declare({ kind, name, run } = {}) {
        if (!KINDS.has(kind)) throw new TypeError("principal.kind must be 'operator' or 'job', got " + JSON.stringify(kind));
        if (typeof name !== "string" || name.trim() === "") throw new TypeError("principal.name must be a non-empty string");
        if (typeof run !== "string" || run.trim() === "") throw new TypeError("principal.run must be a non-empty string");
        const active = DECLARED.getStore();
        if (live(active)) throw new PrincipalAlreadyDeclaredError(active);
        const principal = Object.freeze({ kind, name: name.trim(), run: run.trim(), failures: [], ended: () => !LIVE.has(principal) });
        LIVE.add(principal);
        return principal;
    }

    async function within(principal, fn) {
        try {
            return await DECLARED.run(principal, fn);
        } finally {
            LIVE.delete(principal);
        }
    }

    return { declare, within, live };
}
