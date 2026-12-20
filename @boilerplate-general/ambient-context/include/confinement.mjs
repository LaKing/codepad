// @DOC The read-only CONFINEMENT scope, owned by the caller-authority layer: ß.context.confine runs a callback under a caller's authority, and inside it runAsSystem does not elevate beyond that caller.
//
// Decision: this layer owns the scope because it owns system authority. A
// confinement held in the driver could judge commands, but `runAsSystem` inside
// it still handed system to every other check (the restriction axis, the
// wrapper guard, save paths). Here, the elevation itself is bounded.
//
// Mechanism: `ß.context.mjs` builds one per context (`ß.context.isolated()` gets
// its own). The ß.db wrapper guard (`@database-modules/db/include/confinementGuard.mjs`)
// consumes `confinement()` per call: it asks `readable(database, collection)`, records
// its refusals through `refuse(entry)`, and keys cursor provenance on the
// facade's IDENTITY — one frozen facade per confinement, so a nested one is a
// different frame.
//
// Separate storage, not a key on the identity store: `ß.context.run(other, …)`
// replaces that store wholesale, and a dropped confinement fails OPEN. Same rule
// and reason as `ß.confidential` (module.md).
//
// THE STORE ALONE DECIDES. A module-level counter beside it said "nowhere" once
// the awaited callback settled, while the store still lived in every
// continuation the callback scheduled — the gate went inert there and ambient
// authority applied. The store deliberately outlives the callback so deferred
// work stays inside the boundary; finality of the ledger is therefore not this
// file's claim but the enclosing probe's (`vmfunctions/isolation/probe.mjs`,
// DESCENDED WORK).
//
// Pitfall: accident-grade only. Any in-process code can load an unpatched driver
// copy (probe P5, `@database-modules/db/module.md` Threat model), so this binds
// framework code that goes through `ß.context` and `ß.db`, never hostile code.
import { AsyncLocalStorage } from "node:async_hooks";

export function createConfinement({ isSystem, executionContext, runContext }) {
    const ALS = new AsyncLocalStorage({ name: "ß.context.confinement" });

    function active() {
        const store = ALS.getStore();
        return store === undefined || store === null ? null : store;
    }

    // An unanswerable question is not a permit: a predicate that throws refuses.
    function asks(predicate, database, collection) {
        try {
            return predicate(database, collection) === true;
        } catch (e) {
            void e;
            return false;
        }
    }

    // Run `fn` UNDER `caller` (default: the ambient context), with every read judged
    // by `readable` and every elevation bounded by `caller`'s authority. The refusals
    // come back BESIDE the result rather than as a throw: a ledger a rethrow
    // discarded could not answer "was anything refused", which is what `complete`
    // is computed from. A caller that is not an object (null included) is an
    // identity with no authority: it enters as an empty store.
    async function confine({ readable, caller: given = executionContext() } = {}, fn = () => {}) {
        if (typeof readable !== "function") throw new Error("ß.context.confine requires a readable(database, collection) predicate");
        const caller = given !== null && typeof given === "object" ? given : {};
        const outer = active();
        // NESTING INTERSECTS, in readability and in authority: a callback cannot
        // widen its boundary by entering a second confinement with a laxer
        // predicate or a system store it captured earlier.
        const own = outer === null ? (d, c) => asks(readable, d, c) : (d, c) => outer.facade.readable(d, c) && asks(readable, d, c);
        const callerSystem = isSystem(caller) && (outer === null || outer.callerSystem);
        const store = { caller: callerSystem || outer === null || !isSystem(caller) ? caller : outer.caller, callerSystem, refusals: [], chain: null, facade: null };
        // Self first, then every enclosing confinement, so a refusal provoked in a
        // nested confinement whose result is discarded still reaches the outer one.
        store.chain = outer === null ? [store] : [store, ...outer.chain];
        store.facade = Object.freeze({
            readable: own,
            refuse(entry) {
                for (const enclosing of store.chain) enclosing.refusals.push(entry);
            },
        });
        let result;
        let failure = null;
        await ALS.run(store, async () => {
            try {
                result = await runContext(store.caller, fn);
            } catch (e) {
                failure = e;
            }
        });
        return { result, failure, refusals: store.refusals, completed: failure === null };
    }

    // The active confinement's facade, or null. Grants nothing: `readable` only
    // attenuates and `refuse` only adds records, both fail-safe directions.
    function confinement() {
        const store = active();
        return store === null ? null : store.facade;
    }

    // What `runAsSystem` asks before it elevates: null when elevation is not
    // bounded here (no confinement, or a system caller — not beyond its authority),
    // otherwise `{ caller }`, the store the elevated callback must run under instead.
    // A wrapper and not the store itself, so the decision never depends on what the
    // caller value is. The attenuation is ledgered, because work that asked for
    // authority it did not get may have answered differently than it would on a save.
    function attenuate() {
        const store = active();
        if (store === null || store.callerSystem) return null;
        store.facade.refuse({
            kind: "elevation-attenuated",
            operation: "runAsSystem",
            database: null,
            collection: null,
            detail: "runAsSystem inside a confinement runs under the caller's authority, not system",
        });
        return { caller: store.caller };
    }

    return { confine, confinement, confined: () => active() !== null, attenuate };
}
