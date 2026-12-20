# ambient-context - Async Execution Context

Provides the global `ß.context` accessor — request-scoped data (user identity, groups, permissions) carried across async call chains by Node's `AsyncLocalStorage`, plus the closure-private system context (`runAsSystem` / `isSystem`) that underpins the framework's permission model. Eliminates the need to pass context objects through every function parameter.

## Contracts

| Function | Description |
|----------|-------------|
| `ß.context()` | Returns the current context store object (or a fresh `{}` if none). `ß.context.get()` is an alias. |
| `ß.context.run(store, fn)` | Enters a new async context with the given `store` object, executes `fn`, and returns its result. All code called from `fn` (including across `await` boundaries) sees this store. An active `ß.selftest.captureErrors` sink is CARRIED into the new store (as `runAsSystem` already carries it) — the sink is a logging concern, orthogonal to whose context is entered, so a capture still observes the red lines of code that re-enters a context of its own (a socket handler under its socket's context, an RPC handler, a hook). Inert outside a capture; the carry copies the caller's store with its ACCESSORS intact rather than spreading it. Inside a capture the callee therefore receives that COPY, not the caller's object: `ß.context.assign(…)` writes land on the copy and stay visible through `ß.context()`, but are not observable on the caller's own store after `run` returns (outside a capture they are, unchanged). Capture-only, and the repo's single `assign` call site reads its value back through `ß.context()` in the same context. The selftest routing marker (`logTest`, and its `logTestProbe` modifier — see § Confidential Logging Scope for why a store key is adequate THERE and not for `ß.confidential`) is carried on exactly the same terms and for the same reason. **The carry is TARGET-GATED and that is a contract, not an implementation detail:** each of the three is filled only when the store being entered holds `undefined` for it, so a store that already carries the key — INCLUDING an explicit `null`, or an accessor that never yields `undefined` — is entered as-is. That is the sanctioned way for a store to be AUTHORITATIVE for a marker, and it is load-bearing: the vmFunction isolation pool's job store (`@database-modules/vmfunctions/isolation/pool-jobs.mjs`, `hostJobContext`) relies on it so a worker created inside one job's capture cannot donate that finished sink to a later, unrelated job's `đ`. The session identity stores — channelio's `socketContext` and fox's `foxContext` — hold `logCapture` from birth for the same reason: another party's chain runs a session's work (a write elsewhere pushes to a browser), so a carried sink made a capture count a concurrent browser session's red lines as its own. A socket's context therefore receives a capture only when the socket was created inside it. Fox's per-session timers (the reactive refresh and the debounced broadcast) run through `commsessions.runInSession`, which enters the sink the session was born under (`@fox-modules/fox/store/commsessions.mjs`), because a timer keeps the context of the writer that scheduled it. Never "tighten" the test to also fill a `null` — that re-opens the leak, and the failure mode is silence, not noise. |
| `ß.context.assign(...objects)` | Merges objects into the current context store via `Object.assign`. No-op if no active context. |
| `ß.context.runAsSystem(fn, { actor }?)` | Enters the system context (all permissions granted), executes `fn`, and returns its result. **Inside a confinement whose caller is not system it does not elevate:** `fn` runs under the caller's store and an `elevation-attenuated` record is ledgered (§ Confinement). The only entry point into system context. With `{ actor: true }` the system store also carries the caller's `user_id`: a deliberate, gated elevation of a user's own action keeps it on record (the basedata save stamps `_createdBy` / `_updatedBy` from `user_id`). It grants nothing — `isSystem` tests only the closure-private Symbol — and it is off by default, so boot steps, timers and hooks never stamp a stale outer user. |
| `ß.context.isSystem(ctx?)` | Returns `true` if the given context (or the current one, if omitted) is the system context. Use this in permission-check sites instead of comparing Symbols. |
| `ß.context.confine({ readable, caller? }, fn)` | Runs `fn` inside a read-only **confinement** under `caller`'s authority (default: the current context; a non-object `caller`, null included, is an empty identity with no authority) and returns `{ result, failure, refusals, completed }`, never rethrowing. `readable(database, collection)` is a synchronous predicate the db gate asks at dispatch. Inside it `runAsSystem` does not elevate beyond the caller (see § Confinement). Nesting intersects. |
| `ß.context.confined()` | `true` while the current async context is inside a confinement. Code whose behaviour must differ there (a shared cache, a catch that would substitute a value) asks this. |
| `ß.context.confinement()` | The active confinement's frozen facade `{ readable(database, collection), refuse(entry) }`, or `null`. Consumed by the ß.db wrapper guard (`@database-modules/db/include/confinementGuard.mjs`); grants nothing — `readable` only attenuates, `refuse` only adds ledger records. Its identity is stable per confinement. |
| `await ß.context.invoke(store, fn, { invocation }?)` | An ENTRY point: runs `run(store, fn)` as one **invocation** (§ Invocation frame) and returns its result. Re-enters `invocation` while it is open; else reuses the current open frame whose entry is the same store (a nested wrapper for the same socket); else opens a frame and closes it when `fn` settles. |
| `ß.context.invocation.open(entry)` / `.enter(frame, fn)` / `.close(frame)` / `.current()` | The same frame for an entry whose callback returns before its work ends (the HTTP onRequest hook): open, enter around what must run inside it, close when the work is done (idempotent). `current()` is the open frame or `null`. |
| `ß.context.invocationMemo()` | The open frame's memo `Map`, or `null` outside a frame or in a closed one. Per-call memos live here, never on the store (the database layer's relation-rule resolutions). |
| `await ß.context.isolated()` | A separate context with its own store and its own system marker, as `ß.selftest.isolated()` is a separate registry: how a selftest drives a real context (fastify `selftest@servers/request-context`). Its `runAsSystem` elevates only inside itself; `ß.context.isSystem()` never reads its marker. |
| `ß.confidential(fn)` | Runs `fn` inside the **confidential logging scope** (its own `AsyncLocalStorage`, see below). |
| `ß.confidential.active()` | `true` while the current async context is confidential. |
| `ß.confidential.literal(text)` | Mints a disclosable box from a SOURCE literal. **Refused while a scope is active** — mint at module load / channel registration / socket setup, never at request time. Returns a descriptor string on refusal. |
| `ß.confidential.redact(args)` / `.describe(v)` | Sink-side helpers: arguments → descriptors. Called by the logging sinks, not by ordinary code. |
| `ß.confidential.unbox(args)` | Sink-side, OUTSIDE the scope: each `literal()` box → its text, every other argument unchanged. The `makeLogger` family calls it where it would call `redact`, because a translating logger rebuilds a frozen box from its enumerable keys and would print `{}`. |
| `ß.confidential.errorText(err)` | An error → a headline built from literals only (no `message`, no `stack`, no `constructor.name`). Sink-side. |

## Invocation frame (`ß.context.invoke`, `ß.context.invocation`)

The lifetime of ONE handler call or request, separate from the identity store (`include/invocation.mjs`, its own `AsyncLocalStorage`). It exists because a store can live much longer than a call: channelio runs every handler of a socket in ONE `socketContext` object, so a memo on the store would live as long as the socket. Owner decision (relation rules, 2026-11-14): a per-call resolution never outlives the call.

- **Only entry points open a frame.** `ß.context.run(store, fn)` never touches it, so a nested store replacement with the same actor (`ß.context.run({ ...ß.context(), vmDocumentCache }, …)`) inherits the frame, and `runAsSystem` leaves it alone. A nested context of another identity shares the frame too — memo keys must carry the identity (the relation registry's do).
- **Entry points:** channelio's component/connector wrapper and guarded handler and the admission check (`run@servers/init.mjs`), the HTTP request (`@fastify-modules/fastify/include/request-context.mjs`: opened in onRequest, entered while the request's AsyncResource is created, closed on onResponse or the raw response's `close`, so body parsing, hooks, the handler and a hijacked reply share it), the cross-thread RPC handler (`@boilerplate-loaders/rpc/include/protocol.mjs`), fox socket handlers, and the vmFunction isolation pool's RPC re-entry (the job carries its dispatcher's frame). MCP tool calls run inside their HTTP request's frame.
- **The entry snapshot (`installPreparer` / `prepare`).** One preparer may be installed per process (the database module's relation registry, boot step 2105). `invoke` runs it before `fn` in every frame it opens itself; `ß.context.invocation.prepare(store = ß.context())` runs it for an entry that learns its effective actor later (the HTTP request's last root preHandler, an MCP tool after its actor refresh). It resolves into the frame's memo, so the call's later reads hit it and a change made during the call is not observed; `frame.prepared` records the prepared identity keys and `frame.phase` (`preparing` / `running`) tells a resolution whether it runs at entry. `invoke(store, fn, { fresh: true })` always opens a new frame (a coalesced refresh deciding on its own snapshot). A preparer failure is reported and the call goes on. **Pitfall — no extra tick:** when the preparer has nothing to resolve it answers synchronously and `invoke` calls `fn` in the same tick, as without a preparer; a channelio component registers its handlers before its first `await`, and a packet released on the setup ack must find them (`channelio` selftests `pending-drain-ordering`, `unmirrored-reactive`, `late-dispatch-unmount`; collection view `collection-open-no-buffering`). Only an actor with something to resolve waits, and such a component's early packets are buffered and drained.
- **A closed frame caches nothing:** work deferred past the call (a timer, a fire-and-forget promise) inherits the closed frame, `invocationMemo()` answers `null`, and it resolves afresh. Code outside every frame is correct but uncached.
- Regression: `@database-modules/database/selftest@worker/invocation-frame` (once per invocation, nested contexts, freshness, closed frames, the explicit API) and `@fastify-modules/fastify/selftest@servers/request-invocation-frame` (one frame per HTTP request).

## Confinement (`ß.context.confine`)

The read-only, caller-authority scope the validation probe runs a collection's mold under (`@database-modules/database/aid/include/validation-probe.mjs`). It lives here, in the layer that owns system authority, because that is the only place an elevation can be bounded: a confinement held in the driver judged commands, while `runAsSystem` inside it still handed system to every other check. Source: `include/confinement.mjs`.

- **Caller authority.** `fn` runs under `caller`. Inside, `runAsSystem` with a non-system caller runs its callback under that caller's store — `isSystem()` stays false for the restriction axis, the wrapper guard and the save paths — and ledgers `{ kind: "elevation-attenuated" }`, so an answer computed without the authority the work asked for is never reported complete. A system caller elevates normally: that is not beyond its authority. `isSystem(ctx)` itself is unchanged, so `Permissions.of(snapshot)` still answers for an explicit snapshot.
- **Nesting intersects** in readability and in authority: a nested confinement cannot widen the predicate, and a system store handed to it as `caller` does not lift a non-system outer caller. Every refusal reaches every enclosing ledger.
- **Lifetime.** Separate `AsyncLocalStorage`, not a key on the identity store, for the reason `ß.confidential` gives below: `ß.context.run(other, …)` replaces that store, and a dropped confinement fails open. The store outlives `fn` in every continuation it scheduled, so deferred work stays confined; ledger finality is the enclosing probe's property (`vmfunctions/isolation/probe.mjs`, DESCENDED WORK). Outside the call nothing is confined.
- **Enforcement at dispatch** is the db gate's: the read-command allowlist, the operand positions and cursor fill provenance (`@database-modules/db/module.md`, "The confinement axis").
- **Accident-grade only.** It binds framework code that goes through `ß.context` and the `ß.db` wrapper; hostile in-process code can load its own driver copy and reach mongod around it (probe P5). Pinned by `db/selftest@worker/confined-read-boundary`.

## Confidential Logging Scope (`ß.confidential`)

A second, independent async scope whose only job is to make a payload **unreachable
to every logger in the process**, so no call site has to remember. While it is
active, every sink replaces each argument with a type-and-size DESCRIPTOR.

**The closed set of sinks** — enumerating call sites cannot converge, enumerating the
places that WRITE can, because they all live in `@boilerplate/logging` and
`@boilerplate-general/debug-logging`:

> `ß.log` `ß.msg` `ß.ntc` `ß.message` `ß.notice` `ß.err` `ß.error` `ß.debug` (all via
> `@boilerplate/logging/include/makeLogger.mjs`, hence every `this.<logger>` too) ·
> `ß.try` · `ß.FrameworkError` · `ß.bootlog` · `Ł` · `đ` · `Đ` · `ß.epilog` ·
> `ß.bplog` · `ß.checkpoint` · `ß.trace` · `ß.ansiLink` · `ß.unhandledRejection`.

Outside it on purpose: `ß.impose` / `ß.imposed` (they render a locally built Error and
a global's NAME, never an argument's text) and `ß.createHeapSnapshot`, which renders no
argument at all — it dumps the heap, and containing everything is what it is for.
**Adding a sink means adding the two-line guard.**

The same closed set is the one `ß.selftestRoute()` covers (see
`@boilerplate/documentation.md` § Logging → "Selftest output is separated"). The two
guards differ in their FAIL DIRECTION, and that difference decides their storage:

| | dropped marker means | so the storage must be |
|---|---|---|
| `ß.confidential` | a payload is DISCLOSED — fail-open | separate AsyncLocalStorage a context switch cannot reach |
| `ß.selftestRoute` | a line stays in `runtime/log/current/project.log` — fail-safe | a `ß.context` store key (`logTest`), carried explicitly by `run` and `runAsSystem` |

A sink that never calls `ß.selftestRoute()` therefore has **no code path** to the
selftest file at all: an unclassified sink defaults to OPERATIONAL, by API shape
rather than by call-graph inference. Adding a sink means adding the guard here too —
but forgetting it costs noise, never silence.

```js
const DENIED = ß.confidential.literal("channelio.authz.denied");   // at REGISTRATION

await ß.confidential(async () => {
    ß.ntc("received", payload);                       // ⇒ "<string 12c> <object>"
    ß.ntc(DENIED, "sid=" + sid);                      // ⇒ "channelio.authz.denied <string 7c>"
    ß.ntc(ß.confidential.literal("too late"));        // ⇒ "<string 8c>" — minting is refused here
});
```

Default-deny, and there is **no runtime disclosure at all**: the only disclosable
thing is a box minted before the scope existed. Code that needs to log a resolved
identifier does it OUTSIDE the scope, at the boundary that opened it — see
`@ai-modules/assistant/run/runFunctionTool.mjs` (its whole confidential path logs one
metadata line in a `finally`, after the scope has closed). Code that can only log from
INSIDE someone else's scope mints its closed vocabulary at module load and logs those
boxes — see `@ai-modules/interaction-aid/include/operationRecord.mjs` (`createLineFormat`),
whose `interaction.operation` line runs in-process inside `runFunctionTool`'s scope.

While a scope is active `log-notifications` forwards nothing to the browser: its extender
receives descriptors, which mean nothing to a user (`@database-modules/log-notifications`).

Three rules make the boundary **unforgeable**, and all three replace a cut that was not:

1. **Every character a descriptor emits is a literal from `ß.confidential.mjs`.**
   Nothing is read off the value as text — not `constructor.name` (an input-owned
   property: `{constructor:{name:"…"}}` printed whatever it said), not
   `Symbol.toStringTag`, not `message`, not `stack`. Classification uses only
   `typeof`, `Array.isArray` and `instanceof` against intrinsics, each of which
   yields a boolean this file maps to its own word. A COUNT is the one exception, and
   only after `Number.isSafeInteger`, so a `length` trap returning text is dropped.
2. **The brand lives on the box `literal()` created, in a closure-private `WeakSet`.**
   The old `SAFE in v` / `v[SAFE]` test asked the VALUE, and a `Proxy` answering `has`
   and `get` passed it without ever holding the Symbol. A WeakSet answers on object
   identity, which no trap can supply.
3. **Disclosure authority does not exist where the payload does.** The predecessor
   `safe(anyValue)` was a public callable that disclosed anything verbatim — available
   to every line of code below the boundary, all of which hold the payload. `literal()`
   refuses to mint while a scope is active, so nothing reachable below the boundary can
   create a disclosable box, and no other call discloses anything.

`đ`/`Đ` replace the message with `ß.confidential.errorText(err)` and print frames from
an Error constructed at the sink — `err.stack` is WRITABLE, so a raised error can carry
frame-shaped payload text. The raised error's own frames are the deliberate price.

The same rule covers the routes text takes into a line without being an argument,
because a function's `name` is writable (`Object.defineProperty(fn, "name", {value: …})`):
`ß.try`'s header prints one, and every rendered stack FRAME prints another. Withholding
the frame's `functionName` FIELD is not enough — a name may contain NEWLINES, which V8
writes into the stack verbatim, so `"x\n    at /PAYLOAD.mjs:7:9\nz"` makes the engine
emit a synthetic stack LINE that parses as an ordinary frame with a payload-chosen
FILE. Inside the scope, therefore, a stack line never becomes a frame at all:
`debug-logging/include/error-stack-parser.mjs` returns a withheld frame with no text in any
field, which covers the renderer (`fun/ansi.mjs:getFrameLink`, used by `Ł`, `đ`, `Đ`,
`ß.trace` and the unhandledRejection report) AND the consumers that read `fileName`
themselves (`Ł`'s module segment, `ß.getCallerModule`, `ß.getCallerFilename`). Only the
NUMBER of frames survives. Nothing can authenticate a parsed location — V8's `CallSite`
objects could, but they are gone once `.stack` has been formatted into a string — so the
fail-closed branch is the only honest one.

It is deliberately NOT a key on `ß.context`'s store: `ß.context.run(otherStore, …)`
replaces the identity store wholesale (channelio does that for every socket handler),
and a mark a nested identity switch can drop is not a boundary. Being separate
storage, the scope survives every `ß.context.run` / `runAsSystem` beneath it.

Scope: this governs LOGGING only. The value still flows through the execution path,
still reaches the caller, and is still persisted where persistence is the point (a
chat transcript is state, not a log). Like any ALS store it does NOT cross a thread
boundary — a handler reached by RPC enters the scope again at its own boundary.

Entered today by `@ai-modules/assistant/run/runFunctionTool.mjs` (for an aid exporting
`confidential = true`) and by `@ai-modules/interaction-aid/rpc/interactOnThread`.

## System Context

The system context is a frozen store whose `permissions` value is a closure-private `Symbol("ß.system-permissions")` held inside `ß.context.mjs`. For code **outside** an active system context there is no path to that Symbol:

- It cannot be forged from user input, JSON, or database data (no Symbol survives those).
- It cannot be retrieved via `Symbol.for("ß.system-permissions")` (the Symbol is not registered).
- It is not exposed on `ß` or any other reachable value.

The only way to enter system context is `ß.context.runAsSystem(fn)`; the only way to check for it is `ß.context.isSystem(ctx)`. Grep for `runAsSystem` to audit every escalation point in the codebase.

Use it for framework-level operations that have no user session:

```js
// Boot steps, timers, RPC handlers
await ß.context.runAsSystem(async () => {
    await Collection.document(data).save(); // permitted — system context
});
```

## Declared principal (`runAsSystem(fn, { principal })`)

A userless write has nobody to attribute it to. An operator script or a job that wants its writes on record declares a principal: `ß.context.runAsSystem(fn, { principal: { kind: "operator" | "job", name, run } })` (`include/principal.mjs`). It confers no authority (authority is still the Symbol alone); it only names who the invocation's writes stand for. `cli eval|exec --system` declares an operator for every invocation (`@system-modules/cli`); the activity log records the writes in the user's place (`@database-modules/user-activity-log`).

- **Declared, never guessed.** `kind` is `operator` or `job`, `name` and `run` are non-empty strings; anything else throws `TypeError`. The principal is `ß.context().principal`: a frozen `{ kind, name, run, failures, ended() }`. Readers test it with `ß.context.livePrincipal(value)`, true only for an object a declaration minted and has not ended: a `principal` key put on a store any other way is no principal.
- **Carried as a user is.** It is in the system store `runAsSystem` creates, in a `ß.context.run({ ...ß.context() })` copy, and in a nested `runAsSystem(fn, { actor: true })`; a plain nested `runAsSystem(fn)` drops it, as it drops `user_id`. Like the store, it does not cross RPC. Inside a confinement, declared there or carried by `{ actor: true }`, it rides a fresh store carrying the caller's own property descriptors, accessors kept live (so a grant revoked mid-callback is revoked there too), never the caller's own `principal` (so an expired one on a frozen snapshot is no obstacle): attribution, while the authority stays the caller's.
- **One per invocation.** A second declaration anywhere inside a live one — even behind a plain nested `runAsSystem` — throws `ß.context.PrincipalAlreadyDeclaredError`. The check uses its own AsyncLocalStorage, not the store.
- **Ends with its invocation, and only then.** The principal carries no ender: the declaring `runAsSystem` ends it in a finally once fn settles. A timer or a promise born inside still sees the object (AsyncLocalStorage follows them, Notes below), so readers test `livePrincipal`: an ended principal is no principal, and a new declaration is allowed there. `failures` (what database dispatch could not record) stays readable after the end.

## User Context

User operations (via channelio, fox sockets) run in a context that carries the user's session permissions and groups as live getters over `socket.data`:

```js
const socketContext = {
    sid,
    get user_id() { return socket.data.user_id || null; },
    get permissions() { return socket.data.permissions || {}; },
    get groups() { return socket.data.groups || []; },
};
await ß.context.run(socketContext, async () => {
    await Collection.document(data).save(); // checked against user's collection permissions
});
```

## Context Entry Points

| Entry Point | Context Type | Module |
|-------------|-------------|--------|
| HTTP requests | Fresh non-system context; live identity/grants from server-managed session, anonymous when absent; one invocation frame per request | `@fastify-modules/fastify` |
| Channel handlers | User (from `socket.data`); one invocation frame per handler call (`ß.context.invoke`) | `@fastify-modules/channelio` |
| Boot sequence | System (`ß.context.runAsSystem`) | `@boilerplate/core/boot-manager` |
| Timer hooks | System (`ß.context.runAsSystem`) | `@boilerplate-loaders/timers` |
| RPC handlers | **Least privilege**: caller's propagated context (or empty deny-context); elevates to system only when the handler declares `export const system = true` — see `@boilerplate-loaders/rpc/module.md` § "Permissions Context" | `@boilerplate-loaders/rpc` |
| Fox socket handlers | User (from `socket.data`) | `@fox-modules/fox` |

## Pitfalls

- The system store is **frozen**: calling `ß.context.assign(...)` inside `runAsSystem` throws `TypeError: Cannot add property …, object is not extensible`. Attach per-call data (sid, lang, …) via a user-style `ß.context.run({...}, fn)` instead, or carry it in arguments.
- `assign` outside any active context is a **silent no-op** — the data is simply lost, no error. That is the contract, and why the storage is built without a `defaultValue`: where the runtime honours that option the default is one object shared by every execution outside a run, and an `assign` there (or a write to what `ß.context()` returned) would become the identity of all of them. `ß.context()` outside a run answers a fresh empty object each time (`tester@dev/context-system`).
- Inside `ß.confidential` a log line you expected to be informative reads `<string 42c>`. That is the design, not a bug. `ß.confidential.literal(...)` is the only way to keep text legible, and it works only if you mint the box BEFORE the scope opens (module load, channel registration, socket setup). A `literal()` call at request time silently returns a descriptor — legibility lost, confidentiality kept.
- Runtime identifiers (actor, path, tool, outcome) belong in a metadata line written OUTSIDE the scope by the frame that opened it, not inside it. There is no in-scope call that will disclose them.
- The unforgeability guarantee holds only for code *outside* system context. Code already running inside `runAsSystem` can read the Symbol via `ß.context().permissions` (or capture the store itself) and replay it later through `ß.context.run`. Never hand system-context values to untrusted code.

## Notes

- Built on `AsyncLocalStorage` from `node:async_hooks` — context is automatically propagated through promises, timers, and event callbacks.
- User stores are plain mutable objects; `assign` mutates them in place.
- Context is per-process — the `AsyncLocalStorage` store itself never crosses IPC/RPC thread boundaries. The RPC layer re-establishes context on the receiver: it serializes the caller's `user_id`/`groups`/`permissions`/`lang` (never the system Symbol — a system caller sends only a `{ mode: "system" }` marker) and the handler's own static `system` flag decides elevation locally. See `@boilerplate-loaders/rpc/module.md`.
- Database write operations (`save`, `remove`, `patch`, `activeupdate`) require `ß.context().permissions` to be set. Missing context is denied: the write returns an error message string rather than throwing.
