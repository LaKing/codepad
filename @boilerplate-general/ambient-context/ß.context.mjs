// @DOC Async context management using AsyncLocalStorage
import { AsyncLocalStorage } from "node:async_hooks";
import { createConfinement } from "./include/confinement.mjs";
import { createInvocation } from "./include/invocation.mjs";
import { createPrincipals, PrincipalAlreadyDeclaredError } from "./include/principal.mjs";

async function createContext() {
    // No `defaultValue`: where the runtime honours that option, it is ONE object handed to every caller outside
    // a run, so ß.context.assign() there, or a write to what ß.context() returned, would become the identity of
    // every later execution that has no context of its own. Outside a run there is no store, and
    // executionContext() answers a fresh empty object each time.
    const ALS = new AsyncLocalStorage({ name: "ß.context" });

    function executionContext() {
        return ALS.getStore() || {};
    }

    async function runContext(store = {}, fn = () => {}) {
        // Carry the expected-error capture sink (ß.selftest.captureErrors) across an
        // ordinary context SWITCH, for the reason runAsSystem already carries it below:
        // the sink is a logging concern, orthogonal to whose context is being entered.
        // Code that re-enters a context of its own (a socket handler running under its
        // socket's context, an RPC handler, a hook) otherwise drops it, and the red
        // lines a selftest is deliberately provoking land in the operational log
        // instead of in the assertion — which is how a test that drives a failing
        // handler could not be written at all.
        // The carry is INERT in production (nothing sets `logCapture` outside a
        // capture) and preserves the caller's own store, ACCESSORS INCLUDED: several
        // stores are live views over a socket (`get lang()`), so a spread copy would
        // freeze them at entry.
        // TWO CONSEQUENCES OF THE COPY, CAPTURE-ONLY, BOTH VISIBLE ONLY INSIDE ONE:
        // `assignContext` mutates `ALS.getStore()`, so writes made through
        // `ß.context.assign` inside the entered context land on the copy and are NOT
        // seen on the caller's own object afterwards (they are seen through
        // `ß.context()`, which is where the framework reads them); and property
        // descriptors do not carry private fields or internal slots, so an exotic
        // store (a class instance, a Map) would enter as a plain-ish copy. No such
        // store and no cross-boundary `assign` reader exists in the repository.
        // `logTest` (and its `logTestProbe` modifier) are carried for the SAME reason
        // and on the same terms: they mark "this execution is a registered selftest",
        // which decides which FILE a line is written to (see ß.selftestRoute). A test
        // that enters a context of its own — a permission probe, a socket handler, an
        // RPC — would otherwise have its output land back in the operational log,
        // which is the whole defect being fixed. All three are logging concerns and
        // none confers any authority.
        //
        // WHY A STORE KEY IS ADEQUATE HERE AND NOT FOR ß.confidential (below, and in
        // module.md): the confidential scope fails OPEN when it is dropped — a
        // dropped mark discloses a payload — so it must be storage a switch cannot
        // reach. `logTest` fails SAFE: a dropped mark means the line is written to
        // the operational log, which is where every unclassified line goes anyway.
        // Noise, never silence. The carry below makes the drop not happen; the fail
        // direction is what makes the carry sufficient rather than merely convenient.
        //
        // THE CARRY IS TARGET-GATED, AND THAT IS A CONTRACT. Each marker is filled
        // only when the store being ENTERED holds `undefined` for it, so a store that
        // already carries the key — including an explicit `null`, or an accessor that
        // never yields `undefined` — is entered as-is. That is how a store declares
        // itself AUTHORITATIVE for a marker, and it is load-bearing: the vmFunction
        // isolation pool's `hostJobContext` (@database-modules/vmfunctions) depends on
        // it so a worker created inside one job's capture cannot donate that finished
        // sink to a later, unrelated job's đ. Do NOT "tighten" these tests to fill a
        // `null` as well — that re-opens the leak, and its failure mode is silence.
        // The session identity stores (channelio's `socketContext`, fox's `foxContext`)
        // hold `logCapture` from birth on the same contract: another party's chain runs
        // their work (a write elsewhere pushes to a browser), and a carried sink made a
        // capture count a concurrent browser session's red lines as its own. So the
        // capture is carried into a socket's context only for a socket created inside it.
        // Fox's debounced per-session work (refresh, broadcast) enters the session's birth
        // sink the same way, through commsessions.runInSession: a timer keeps its writer's store.
        const outer = ALS.getStore();
        const capture = outer?.logCapture;
        const logTest = outer?.logTest;
        const logTestProbe = outer?.logTestProbe;
        const carryCapture = capture !== undefined && store !== null && typeof store === "object" && store.logCapture === undefined;
        const carryTest = logTest !== undefined && store !== null && typeof store === "object" && store.logTest === undefined;
        const carryProbe = logTestProbe !== undefined && store !== null && typeof store === "object" && store.logTestProbe === undefined;
        if (carryCapture || carryTest || carryProbe) {
            const carried = Object.create(Object.getPrototypeOf(store), Object.getOwnPropertyDescriptors(store));
            if (carryCapture) carried.logCapture = capture;
            if (carryTest) carried.logTest = logTest;
            if (carryProbe) carried.logTestProbe = logTestProbe;
            return await ALS.run(carried, fn);
        }
        return await ALS.run(store, fn);
    }

    function assignContext(...o) {
        const s = ALS.getStore();
        if (!s) return;
        Object.assign(s, ...o);
    }

    // System context — private, non-global Symbol kept entirely inside this closure.
    // The Symbol is never exposed as a value, so no other code (including admin-authored
    // vmFunctions or any module with `ß` in scope) can read it and forge a context that
    // passes isSystem(). The only way into system context is runAsSystem(); the only way
    // to check for it is isSystem(ctx).
    const SYSTEM_PERMISSIONS = Symbol("ß.system-permissions");
    const SYSTEM_STORE = Object.freeze({ permissions: SYSTEM_PERMISSIONS });
    // The confinement scope (include/confinement.mjs): runAsSystem consults it before elevating.
    const confinement = createConfinement({ isSystem, executionContext, runContext });
    // The invocation frame (include/invocation.mjs): per-call memo lifetime, separate from the identity store.
    const invocation = createInvocation();
    // The declared non-user principal (include/principal.mjs): one per invocation, ended when its runAsSystem settles.
    const principals = createPrincipals();

    // `{ actor: true }` elevates ON BEHALF of the current user: the system store also carries the
    // caller's `user_id`, so the audit stamps of what runs inside (`_createdBy` / `_updatedBy` in the
    // basedata save path) name that user instead of nobody. It confers nothing: authority is the
    // closure-private Symbol alone (isSystem tests nothing else, and the collection permission checks
    // bypass on isSystem before any user is looked at). For a deliberate, gated elevation of a user's
    // own action — the action stays theirs on record. Off by default: boot steps, timers and hooks
    // have no user to name, and a stale outer user must not be stamped onto their writes.
    // `{ principal: { kind, name, run } }` declares the operator or job the invocation's userless writes are attributed to
    // (include/principal.mjs). It too confers nothing; it is ended in a finally once fn settles, for every caller.
    async function runAsSystem(fn = () => {}, { actor = false, principal } = {}) {
        if (principal === undefined) return await elevate(fn, actor, null);
        const declared = principals.declare(principal);
        return await principals.within(declared, () => elevate(fn, actor, declared));
    }

    async function elevate(fn, actor, declared) {
        // Inside a confinement whose caller is not system, elevation is bounded by
        // the caller (include/confinement.mjs): fn runs under the caller's store and
        // the attenuation is ledgered. `isSystem` stays a pure test, because
        // Permissions.of(snapshot) must still answer for an explicit system snapshot.
        // A principal is attribution, not authority: declared here, or carried by `{ actor: true }` exactly as outside a
        // confinement, it rides on a FRESH store carrying the caller's own property descriptors, accessors as accessors,
        // so live getters (channelio's `permissions` over the session) are re-read on every access and a revoked grant
        // is revoked here too: the authority stays the caller's, live. Fresh, and the caller's `principal` descriptor
        // is skipped, because the caller may be a frozen snapshot whose own expired `principal` is non-configurable.
        const bounded = confinement.attenuate();
        if (bounded !== null) {
            const outerPrincipal = ALS.getStore()?.principal;
            const principal = declared || (actor && principals.live(outerPrincipal) ? outerPrincipal : null);
            if (principal === null) return await runContext(bounded.caller, fn);
            const descriptors = Object.getOwnPropertyDescriptors(bounded.caller);
            delete descriptors.principal;
            const attributed = Object.create(Object.getPrototypeOf(bounded.caller), descriptors);
            Object.defineProperty(attributed, "principal", { value: principal, enumerable: true, writable: false, configurable: true });
            return await runContext(attributed, fn);
        }
        // Carry the expected-error capture sink (ß.selftest.captureErrors)
        // across privilege elevation: the sink is a logging concern,
        // orthogonal to permissions, and a capture wrapping code that
        // internally elevates (boot steps, resolution onMold hooks, timers)
        // must still observe its đ / red-logger output. Everything else about
        // the system store stays frozen and closure-private.
        // `logTest`/`logTestProbe` ride along for the same reason (a selftest
        // declaring `export const system = true` runs its whole body elevated),
        // and like the capture sink they are logging concerns that confer no
        // authority: `isSystem` still tests ONLY the closure-private Symbol.
        const outer = ALS.getStore();
        const capture = outer?.logCapture;
        const logTest = outer?.logTest;
        const logTestProbe = outer?.logTestProbe;
        const userId = actor ? outer?.user_id : undefined;
        const onBehalf = userId !== undefined && userId !== null && userId !== "";
        // A principal is carried exactly as a user is: only `{ actor: true }` takes the outer one along.
        const principal = declared || (actor && principals.live(outer?.principal) ? outer.principal : null);
        if (capture || logTest || onBehalf || principal) {
            const store = { permissions: SYSTEM_PERMISSIONS };
            if (capture) store.logCapture = capture;
            if (logTest) store.logTest = logTest;
            if (logTestProbe) store.logTestProbe = logTestProbe;
            if (onBehalf) store.user_id = userId;
            if (principal) store.principal = principal;
            return await ALS.run(Object.freeze(store), fn);
        }
        return await ALS.run(SYSTEM_STORE, fn);
    }

    function isSystem(ctx = executionContext()) {
        return ctx?.permissions === SYSTEM_PERMISSIONS;
    }

    Object.assign(executionContext, {
        run: runContext,
        get: executionContext,
        assign: assignContext,
        runAsSystem,
        isSystem,
        PrincipalAlreadyDeclaredError,
        // True only for a principal a runAsSystem declaration minted and has not yet ended (include/principal.mjs).
        livePrincipal: principals.live,
        confine: confinement.confine,
        confinement: confinement.confinement,
        confined: confinement.confined,
        invoke: (store, fn, options) => invocation.invoke(runContext, store, fn, options),
        invocation: Object.freeze({
            open: invocation.open,
            close: invocation.close,
            current: invocation.current,
            enter: invocation.enter,
            prepare: (store = executionContext()) => invocation.prepare(store),
            installPreparer: invocation.installPreparer,
        }),
        invocationMemo: invocation.memo,
    });

    return executionContext;
}

// `isolated()` — a fresh context with its own store and its own system marker, as ß.selftest.isolated() is a
// fresh registry: how a selftest drives a real context (fastify selftest@servers/request-context) without the
// thread's. Its runAsSystem elevates only inside itself; ß.context.isSystem() never reads its marker.
export default async function () {
    const context = await createContext();
    context.isolated = createContext;
    return context;
}

// ß.context.run(store, () => handler())   // enter a user context
// ß.context.runAsSystem(() => handler())  // enter system context (all permissions granted)
// ß.context.runAsSystem(fn, { actor: true }) // …on behalf of the current user (audit stamps name them)
// ß.context.runAsSystem(fn, { principal: { kind: "operator"|"job", name, run } }) // …attributed to a declared non-user principal
// ß.context.livePrincipal(value)          // true for a declared principal whose invocation has not ended
// ß.context.isSystem()                    // true if current context is system
// ß.context.isSystem(ctx)                 // true if the given context is system
// await ß.context.confine({ readable, caller }, fn) // read-only confinement under caller's authority → { result, failure, refusals, completed }
// ß.context.confined()                    // true inside a confinement
// ß.context.confinement()                 // the active confinement's facade (for the ß.db guard), or null
// await ß.context.invoke(store, fn)       // an ENTRY point: run fn as one invocation (its own memo frame)
// ß.context.invocation.open/enter/close   // the same frame, for an entry whose callback returns before its work ends
// ß.context.invocationMemo()              // the open frame's memo Map, or null
// ß.context.get()                         // fetch current values
// ß.context.assign(patch)                 // extend the current store, if needed
// await ß.context.isolated()              // a separate context, for selftests
