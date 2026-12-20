# Closed-Namespace Module System — Architecture & Migration Plan

> **Status: IMPLEMENTED — this is the living spec of how the framework works.**
> Design direction locked 2026-06-16 (LaKing + Claude); migrated and enforced
> since 2026-06. `this.ingress(ß.module.X)` is the cross-module verb, the
> per-module `ß.run`/`fun`/`store`/`rpc`/`aid` buckets are gone, and the boot gate
> (`@system-modules/namespace-scan/module@admin.mjs`) calls `process.exit(109)` on
> a scan-integrity failure, a bare cross-module consumer, or a cycle in the
> enforced graph. **One part remains open:** Phase 4 Part B — closing the global
> service factories (`ß.database`, `ß.id`, `ß.translate`, …), whose edges the scan
> still tracks report-only. That work is specified in
> `documentation/plans/closed-namespace-phase4-plan.md`.
>
> **Read §1 and the inline `file:line` citations as history**, not as current
> state: they describe the pre-migration codebase the plan was written against
> (§1's "impose enforces nothing" is precisely what the migration fixed). The
> change-by-change record is `documentation/archive/closed-namespace-migration-log.md`;
> the current graph is `var/documentation/module-hierarchy.md`.
>
> **Provenance:** distilled from a multi-agent research+design workflow (3 candidate
> designs — string-address / scoped-facade / hybrid-capability — each adversarially
> reviewed, over a 6-probe codebase digest). Full working notes: `var/tmp/cns-report.md`.

---

## 1. Problem (historical — the pre-migration state this plan was written against)

The framework's stated modular philosophy is: cross-module references go through
`this.impose()`, so modules form a separable **pyramid** and the framework can spawn
diverse applications by composing different module sets.

In practice this is **unenforced convention, not architecture**:

- **`ß` is a true global.** `ß.run.<module>.<fn>`, `ß.fun.<module>`, `ß.store.<module>`,
  `ß.rpc.<module>`, `ß.aid.<module>` are reachable from every module by plain property
  lookup. Nothing prevents reaching into a peer's internals.
- **`this.impose()` enforces nothing.** It is a definedness guard
  (`@boilerplate/core/module-manager.mjs:52-60` — `process.exit(108)` if the argument is
  `undefined`) plus a bookkeeping line that records an edge in `ModuleRelations` for the
  read-only `dependency-graph.mjs` reporter (`module-manager.mjs:161-180`). The value
  `ß.run.x.y` is already dereferenced by the engine *before* impose ever sees it.
- **~half of `ß.run.*` uses bypass impose** (bare direct calls). ~35 bare cross-collection
  call sites; **27 of them have no `impose` anywhere in the owning module** — silent
  couplings that "work by luck" and would become load failures the moment the global is
  closed. These are precisely the spaghetti edges that flatten the intended pyramid.
- **Even declared edges are undirected.** impose records that A depends on B but never
  checks that B is *lower* than A. A base module can legally reach into an app module,
  which is what actually destroys the pyramid.

**Goal:** a strictly enforced policy with **no escape hatch** for cross-module business
coupling, architecturally sound, yielding a directed-acyclic **pyramid** of separable
modules.

## 2. Locked decisions

| # | Decision | Choice |
|---|----------|--------|
| D1 | Strictness | **Closed namespace** — peer business surfaces are not reachable from global `ß`. Caller-identity-bearing access only. |
| D2 | Granularity | **Per-module** — every cross-module edge is declared, intra-collection included. A collection is not a free-for-all. |
| D3 | Declaration source | **Derived from the access calls** — each `this.ingress('x')` *is* the dependency declaration (statically scanned for completeness; no separate per-module manifest). |
| D4 | Call shape | **`this.ingress('module')` → the target module's context** — the identity-bearing port of `ß.module`, a callable Proxy so both `this.ingress('x')` and `this.ingress.x` work; navigate `.run.x` / `.fun.y` / `.database(...)`. `this.impose` is **kept unchanged** as the legacy value-form verb. |
| D5 | Ambient line | **Maximal ingress.** Only the irreducible floor (context methods, loggers, `ß.context`, type-guards) + process constants + the kernel stay free. *Everything else module-owned is reached via `ingress`* (a declared, pyramid-checked edge) — including `id`, `database`, `basedata`, `getVmContext`, `translate`. |
| D6 | Exposure | **Full context now, tighten later.** `ingress` returns the whole context; the resolver is built so a public-surface restriction (module.mjs `return` = the module's API, the **`egress`** surface) can layer on later **without another cutover**. |
| D7 | Pyramid axis | **Topological levels + tie-break file.** Rank = level in the actual ingress-edge DAG; a tiny file only breaks ties and pins sanctioned inversions. |
| D8 | hooks / rpc | **hooks stay free** (inversion of control). **RPC transport stays free**; a point-to-point rpc call to a named peer is an `ingress` edge. |
| D9 | Rollout | **Incremental with a compatibility window** (forced by D5's scale): globals kept working + deprecated + WARN-scanned, migrate per-collection, flip to FATAL when clean, then delete the globals. |

> **Why `ingress`, and why not `this.module`?** `this.module` is already occupied — it is
> the module's own *name* (a string), set in `createContext` (`module-manager.mjs:219`) and
> read in 41 places (every loader's `path.join(this.repository, this.collection, this.module,
> …)`, the db patterns' `{ [this.module]: true }`, `boot-manager.mjs` `o.resource`,
> `threads.mjs` `[this.module]` keys). `ingress` names the mechanism for what it is: a
> **controlled point of entry** into another module — gated, edge-recording, pyramid-checked
> — with `egress` (D6) as the natural directional pair for a module's exposed surface.

## 3. Target architecture

### 3.1 The single rule

```js
// module.mjs — declare once, capture into the returned context:
export default async function () {
    const database  = this.ingress('database');
    const vuetiform = this.ingress('vuetiform');
    return {
        operation:      database.run.operation,
        documentParser: vuetiform.run.documentParser,
    };
}

// any procedure / channel handler — lazy, resolved at call time:
const { build_channels } = await this.ingress('channelio').run.getBuildChannels({ build });
const id = this.ingress('document-id').id(value).bson();
const Col = this.ingress('database').database('mydb').collection('items');
```

`this.ingress('assistant')` (a per-context callable Proxy — both `this.ingress('assistant')`
and `this.ingress.assistant` resolve identically):
1. resolves the target module's context via the manager registry
   (`ß.ModuleManager.getModuleContext('assistant')`, `module-manager.mjs:349`);
2. records the **caller → target** edge (caller identity is the `{repository, collection,
   module, file}` already closed over by the per-context accessor, mirroring the closure in
   `module-manager.mjs:166-168`);
3. checks the pyramid (§3.9);
4. returns the context (full context for now, §3.6).

A miss (unknown module) reuses the definedness-guard contract — **"unknown module → exit"**
(`exit 108`). `this.impose` is untouched and coexists (the legacy value-form verb, §1); it
is **not** the cross-module access path any more — `ingress` is.

> **`ingress` targets a *module*; the loader *kinds* (`run`/`fun`/`store`/`rpc`/`aid`) are
> sub-namespaces of its context.** `this.ingress('assistant').run.x`, `.fun.y`, `.aid.z`.
> (`'aid'` is a kind, not a module — aids are normally consumed via the enumerator API,
> §3.8, not by a named `ingress`.)

### 3.2 What leaves the global (closed by absence)

A JS `Proxy` `get`-trap **cannot identify its caller** (it receives only
`target, prop, receiver`), and there is no AsyncLocalStorage carrying module identity. So
the global **cannot** be runtime-gated by a smart Proxy. The close is therefore achieved by
**absence** — the peer surface simply is not on `ß` — backstopped by a hard static scan
(§3.10) for completeness:

**Removed from global `ß`:**
- the peer buckets `ß.run`, `ß.fun`, `ß.store`, `ß.rpc`, `ß.aid` (as cross-module reach);
- the `ß.module` Proxy and `ß.module(name)` accessor (`module-manager.mjs:374-378`) —
  replaced by the per-context, identity-bearing `this.ingress` (§3.1);
- every module-owned **service factory**: `ß.id`, `ß.database`, `ß.basedata`,
  `ß.catalog`/`ß.calculation`/`ß.datapoints`/`ß.timeseries`/`ß.conversations`,
  `ß.getVmContext`, `ß.db`, `ß.pattern`/`ß.patterns`, `ß.translate`/`ß.lang`, `ß.format`,
  `ß.fetchJson`/https-api, `ß.acorn`, `ß.fs`, the `ß.eval`/`ß.function`/`ß.script` family,
  object/helper utilities — anything owned by a module and addressed as a flat `ß.<name>`
  that is not in the ambient floor.

A stray `ß.run.peer.x` after closure resolves to `undefined` and throws a real
`TypeError` (not a silent leak); the static scan catches it at build before it ships.

### 3.3 The ambient floor (stays free)

The irreducible set needed to bootstrap and use `ingress` itself, plus process-level values
and the kernel. These stay available (on global `ß` **and** injected on every `this`) and
create **no** `ingress` edge:

- **context methods** — `ingress` / `impose` / `import` / `invoke` / the per-module `Error`
  (`module-manager.mjs:158-213`);
- **loggers** — `log`/`msg`/`ntc`/`err`/`notice`/`error`/`debug` and the glyphs
  `Ł`/`đ`/`Đ` (used by core, non-module code too — must stay global);
- **`ß.context`** — the async context (ambient *by definition*) + `runAsSystem`/`isSystem`;
- **type-guards** — `is*` / `typeof` (the kernel itself uses `ß.isObject`/`ß.isArray`/
  `ß.isFunction`, `module-manager.mjs:74,81-82` — these *cannot* move off the global);
- **process constants** — `ß.CWD`/`VAR`/`CFG`/`THREAD`/`HOSTNAME`/`DEV`/`PROD`/`MODE`, etc.
  (values, not services — no edge to declare);
- **the kernel** — `ß.ModuleManager` (the one privileged object; §3.8).

> Ambient providers are themselves modules that `ingress` what they need internally — e.g.
> the full-word loggers use `translate`, but the logging module reaches it via its own
> `ingress`, so the ambient `this.log` distributed everywhere is a bound function whose
> closure already has it. No "primitive with no `this`" reappears (this was the flaw that
> killed every naive design — see §8).

**Injection seam (already exists):** ambient functions register via
`ß.ModuleManager.setCommonContextFunction(fn)` (`module-manager.mjs:370-372`), which fills
`ModuleFunctions`; `getModuleContextForResource` applies them to every resource context
(`module-manager.mjs:245-247`). Implementation note: also apply `ModuleFunctions` in
`createContext` (`:215-234`) so `module.mjs` bodies see the same floor.

### 3.4 The registry and the single registration seam

Today each loader **dual-writes**: global `ß.<kind>[module]` **and** the module Context via
`setModuleContext` (run `run/module.mjs:122-125`; fun `:97-100`; store `:123-128`; rpc
`:173-176`; aid writes global only, `aid/module@servers.mjs:202-203`). There is **no single
chokepoint** — each loader writes the global independently.

**Target:** a Registry held privately inside the ModuleManager closure (sibling to
`ModuleContext`/`ModuleLoaders`/`ModuleRelations`). Every loader funnels through one seam,
e.g. `ß.ModuleManager.registerExports(module, kind, table)`, which:
- stores into the Registry (keyed `module → kind → name → wrapper`), and
- calls `setModuleContext(module, { [kind]: container })` so own-access (`this.<kind>.x`)
  keeps working.

The global `ß.<kind>[module]` write is **deleted** (after the compat window, §5).

> **The `run`-loader fix.** `run/module.mjs:125` hands `setModuleContext` the **global**
> object `ß.run[module]` (created at `:122`). When the global half is removed, `run` must
> build a **local** container first (as fun/store/rpc already do) and pass *that* to
> `setModuleContext`, or `this.run` goes `undefined`.

### 3.5 Self-access is unaffected

`this.run.x` already resolves through the **Context prototype chain**, not the global —
`getModuleContextForResource` does `Object.create(Context)` (`module-manager.mjs:250`) and
module-level containers resolve live on `Context` (`:237,249`). Proven live:
`ß.run.collections === ß.module('collections').run`. Closing the *global* peer buckets does
**not** touch self-access (after the §3.4 `run` fix). No self-access call site changes.

### 3.6 Exposure: full context now, tighten later (D6)

`ingress` returns `getModuleContext(target)` — the full context — **through an indirection**
`ß.ModuleManager.resolveModule(callerCtx, targetName)`. Today `resolveModule` returns the
full Context. Later, a module may declare a public surface (its `module.mjs` `return {...}`
becomes its API; `run`/`fun`/`store` become internal unless re-exported), and
`resolveModule` returns the restricted facade instead. **Because every consumer already goes
through `this.ingress` → `resolveModule`, the restriction is an internal change with zero
call-site churn — no second cutover.** The natural name for that declared public surface is
**`egress`** (what a module exposes to dependents) — the directional pair to `ingress`
(reaching down into a dependency), mapping onto the pyramid itself.

### 3.7 hooks and rpc (D8)

- **hooks stay free.** Firing `ß.hooks.navigation(...)` names only a *string*, never a
  provider — inversion of control. Gating would invert the dependency direction and force
  firing modules to know subscribers. The name-keyed shared registry, `.sequence`/`.active`
  dispatch (`hooks/module.mjs:59-127`), the cross-module redefinition guard (`exit 34`), and
  the `if (ß.hooks.name)` unregistered-guard semantics (do **not** auto-create empty
  dispatchers) are all preserved. The dependency-graph's hook-edge inversion is kept for
  *reporting* only and is **not** fed into the pyramid check.
- **RPC transport stays free.** The zmq transport and receiver-side least-privilege
  (`export const system === true` read on the receiver; the system Symbol never crosses the
  wire) are unchanged. A **point-to-point** rpc call to a named peer (`ß.rpc.B.fn`) names
  module B, so it becomes an `ingress` edge: `this.ingress('B').rpc.fn(...)`. Broadcast /
  consistency fan-outs go through `ß.thread`/`ß.context` primitives (free), so they incur no
  new declarations.

### 3.8 Kernel surface: the privileged data-driven resolver

Three sites resolve a target from **runtime data**, not a static name, and have no business
caller — they are framework infrastructure and route through `ß.ModuleManager`:

- **RPC inbound dispatcher** — `rpc/include/protocol.mjs:215`
  `ß[loader]?.[module]?.[name]?.[ß.THREAD]` → `ß.ModuleManager.resolveRunner(loader, module,
  name, thread)`. **Without this, closing the namespace breaks all cross-thread RPC.**
- **aid execution by payload** — `runFunctionTool.mjs`, `chats/.../Chat.mjs` resolve
  `ß.aid[module][name]` from the LLM/wire → `resolveRunner('aid', module, name)`.
- **pattern dispatch** — `ß.run[pattern].fn` (`collections.mjs:88-89`,
  `collectionsDocumentDefinition.mjs:9`, `initDefinition.mjs:20`) → `resolveRunner('run',
  pattern, fn, thread)`.

**Enumerators** (data-driven catalog walks) move to a value-bearing privileged API,
mirroring the existing `listModules()` / `ß.module()` model:

- `ß.ModuleManager.listSurface(kind)` → `[{ module, name, value, meta }]` — replaces every
  `Object.keys(ß.aid)` walk: `getFunctionTools.mjs`, the MCP `tools/list` + count
  (`mcp-server/module@mcp.mjs`, `aid@mcp/listTools.mjs`, `serverInfo.mjs`,
  `route.mcp.mjs`), `AssistantSidebar.mjs`, `DumaChat.mjs`. `meta` carries
  `category`/`description`/`scope`/`inputSchema`. *Recommend* de-duping the three identical
  aid-catalog loops into one shared `this.ingress('assistant').run.listAids`.
- `ß.ModuleManager.registerSurface(...)` / `unregisterSurface(...)` — privileged
  register/unregister so `custom-aids` can keep writing/deleting **its own** bucket
  (`register.mjs`, `reloadAid.mjs`, `registerCustomAids.mjs`).

> **`resolveRunner` is a deliberate, named bypass.** It is on global `ß.ModuleManager`, so
> any on-thread code can call it edge-free. **Symbol-scope it** (inject it only into
> framework-runtime contexts, not business module contexts) — or accept and *document* it as
> the one privileged kernel surface. It is the honest cost of data-driven dispatch and
> applies to all three designs; do not claim "the only way to reach a peer is `ingress`"
> while it exists. The CLI `ß.eval` is likewise a privileged superuser surface (anything that
> can eval owns the box); this is mitigated by who can reach eval, not by the namespace.

### 3.9 The pyramid: topological levels + tie-break (D7)

The ingress graph under **maximal ingress** is dense and complete, so its own topological
order is meaningful.

- **Rank** of a module = its level in the directed ingress-edge DAG (longest path from a sink
  / Kahn layering). Foundational modules (reached by many, reaching few) sit low; app leaves
  sit high.
- **Invariant:** an edge caller → target is legal iff `rank(caller) > rank(target)` (you may
  only `ingress` **downward**). Equal-rank edges are permitted but the equal-rank subgraph
  must be **acyclic** (Tarjan SCC; any SCC > 1 → `exit 109`, a distinct code so a pyramid
  breach is distinguishable from a missing dep at `exit 108`).
- **Tie-break / exception file** (the *only* hand-maintained artifact — small, not a
  per-module manifest): breaks ties when topological levels are ambiguous, and **pins
  sanctioned inversions** that are correct by design — notably `database-patterns` (in
  `@boilerplate-loaders`, structurally low) orchestrating pattern handlers `basedata` /
  `datapoints` / `calculation` / `foxaction` (in higher collections). These are routed
  through `resolveRunner` (already ungated) and whitelisted in the file so the rank check
  does not reject them.
- The ranking is **derived from the captured edge graph** (the static scan produces it), so
  it is self-maintaining; the file only adjusts. A cycle or an upward edge fails the build
  (§3.10), pointing at the offending edge.

### 3.10 Enforcement points

There is **no runtime caller-aware Proxy** (impossible, §3.2). Enforcement is:

1. **Resolve-time (primary).** Inside `this.ingress` → `resolveModule`: unknown target →
   `exit 108`; upward / cyclic edge → `exit 109`. Fail-fast at boot, same character as
   today's `exit 108`.
2. **Static acorn scan (completeness backstop).** Because `ingress` edges are only *recorded*
   when an `ingress` call executes (lazy/conditional paths record nothing at runtime), a
   builder-thread `run@builder` step — mirroring
   `@vue-modules/vite/run@builder/frontendDependencies.mjs` (which already hard-fails the
   frontend build with `process.exit(108)`) — acorn-parses every backend `.mjs`, extracts
   `this.ingress('X')` accessor literals **and** any surviving bare `ß.run.X.` / `ß.fun.X.` /
   `ß.store.X.` / `ß.rpc.X.` / `ß.aid.X.` peer access, then:
   - rejects any **bare peer access** to a non-self module (the closed-namespace invariant);
   - validates every static edge against the Registry + the rank pyramid;
   - builds the edge graph that feeds the topological ranking (§3.9).

   This is what makes enforcement **complete** rather than coverage-dependent, and it must be
   a **hard gate that runs before** the runtime globals are removed — recovering the
   boot-time fail-fast that today catches a typo'd `impose(ß.run.x.TYPO)` at `exit 108`.

## 4. Concrete code-level change list

Grounded in current `file:line`. (Implementation reference, not an instruction to act now.)

| Area | Current | Change |
|------|---------|--------|
| `ingress` accessor (NEW) | none — add in `getExtendedFunctions` (`module-manager.mjs:158-213`), beside `impose` | new per-context callable Proxy `ingress('module')` / `ingress.module` → `resolveModule(callerCtx, module)`: resolve target context, record caller→target edge, pyramid-check, return context. |
| `impose` context method | `module-manager.mjs:161-180` | **unchanged** — kept as the legacy value-form definedness-assert + `ModuleRelations` bookkeeping. (Whether it eventually retires is deferred.) |
| module registry | dual-writes per loader | new private `Registry` Map + `registerExports(module, kind, table)` seam; loaders stop writing global `ß.<kind>[module]`. |
| `run` loader | `run/module.mjs:122-125` hands global ref to `setModuleContext` | build a **local** container, pass that to `setModuleContext`; register into Registry. |
| fun/store/rpc/aid loaders | `fun:97-100`, `store:123-128`, `rpc:173-176`, `aid@servers:202-203` | route through `registerExports`; aid gains a context overlay (today none). |
| ambient floor | loggers + ExtendedFunctions in `createContext`/`getModuleContextForResource` | register context/type-guards via `setCommonContextFunction` (`:370-372`); apply `ModuleFunctions` in `createContext` too. |
| `ß.module` Proxy | `module-manager.mjs:374-378` | remove from global; the per-context `this.ingress('name')` → `getModuleContext` via `resolveModule` replaces it. |
| service factories | core-loaded `ß.<name>.mjs` → flat `ß.<name>` (`core-loader.mjs:110`) | keep the *factory* in its owning module's context; remove the flat global; consumers `ingress` the owning module. |
| RPC dispatcher | `rpc/include/protocol.mjs:215` computed `ß[loader][module][name][thread]` | `ß.ModuleManager.resolveRunner(loader, module, name, thread)`. |
| pattern dispatch | `ß.run[pattern].*` (collections/database) | `resolveRunner('run', pattern, fn, thread)`. |
| aid enumerators | `Object.keys(ß.aid)` walks (7+ sites) | `ß.ModuleManager.listSurface('aid')`; custom-aids → `registerSurface`/`unregisterSurface`. |
| static scanner | frontend-only `frontendDependencies.mjs` | new backend `run@builder` analogue (acorn), WARN then FATAL. |
| pyramid | none (no rank metadata anywhere) | topological ranking from the scanned graph + a small tie-break/exception file. |

## 5. Migration plan (phased, reversible) — DONE except Phase 4's service factories

> Phases 0–3 and 5 are complete, and Phase 4 closed `aid` → `store`/`rpc` →
> `fun`/`run` and flipped the scan to FATAL. What is left of Phase 4 is the
> service-factory tail (`id`, `database`, …) and finally `ß.module` — see
> `documentation/plans/closed-namespace-phase4-plan.md` (Part A cuts complete,
> Part B not started).

**Principle:** the legacy globals keep working the entire time (compatibility window). Each
step is independently revertible. Nothing flips to FATAL until its scan is clean.

- **Phase 0 — Instrument (zero behaviour change).** Stand up the backend static scanner in
  **WARN/report-only** mode. Output: the authoritative, complete list of cross-module edges,
  the bare/undeclared sites (the ~27 silent couplings), and the first topological-rank draft.
  No code paths change. *Reversible: delete the scanner.*
- **Phase 1 — Registry + `ingress` accessor + ambient seam (additive).** Build the Registry
  and `registerExports` **alongside** the existing dual-write (globals still populated). Add
  the new `this.ingress('module')` accessor (callable Proxy) → `resolveModule`, leaving
  `this.impose` untouched. Register the ambient floor via `setCommonContextFunction`. Apply
  the `run`-loader local-container fix. System boots identically; both access styles work.
  *Reversible: feature-flag the new path.*
- **Phase 2 — Migrate call sites, collection by collection.** Convert `ß.run.X.y` /
  `ß.id` / `ß.database` / … to `this.ingress('X').…`, leaf collections inward (fewest
  dependents first), adding the missing `ingress` edges for the 27 silent couplings. Mostly
  an acorn codemod (string-literal addresses are mechanical); the hard classes get hand
  review: the ~41 capture-into-const sites (follow the binding), the 37 optional-chained soft
  deps (→ a soft variant that returns `undefined`), and the data-driven sites (→
  `resolveRunner`). After each collection: scan stays green, `verify.sh` passes. *Reversible
  per collection.*
- **Phase 3 — Wire the kernel resolver + enumerators.** Move the RPC dispatcher, pattern
  dispatch, aid execution, and the aid enumerators onto `resolveRunner` / `listSurface`.
  Symbol-scope `resolveRunner`. *Reversible: the globals still back these until Phase 4.*
- **Phase 4 — Close, namespace by namespace.** Once a namespace's scan shows **zero**
  remaining bare cross-module access, stop dual-writing its global and **delete it**; flip
  that namespace's scan to **FATAL**. Order: `aid` → `store`/`rpc` → `fun`/`run` → service
  factories (`id`, `database`, …) → finally `ß.module`. *Reversible until the global is
  deleted; the FATAL flip is the point of no return for that namespace.*
- **Phase 5 — Enforce the pyramid.** With the full graph captured, finalize the
  topological ranking + tie-break file; turn on the `rank`/cycle check (`exit 109`).
  Add a selftest that asserts the graph is a rank-monotone DAG (regression memory).

**Definition of done:** global `ß` carries only the ambient floor + process constants +
`ß.ModuleManager`; every cross-module edge is an `this.ingress('module')` recorded against a
rank-monotone DAG; the static scan is FATAL and green; `resolveRunner` is the sole, named,
scoped data-driven bypass.

## 6. Risks & residual hatches (stated honestly)

- **`resolveRunner` / `ß.eval` are real bypasses.** Named, privileged kernel surfaces, not
  closed. Mitigation is scoping + access control, not the namespace design. Accept and
  document.
- **Full-context exposure (D6) leaks transitively** — reaching A via `ingress` exposes A's
  own outward handles. Acceptable now; the `resolveModule` indirection lets a public-surface
  (`egress`) restriction close it with no call-site churn.
- **Returned contexts are passable objects** (confused-deputy). Lower risk here than in the
  facade designs (no per-caller-stamped capability; the edge is recorded at the `ingress`
  call, and the returned context is the target's shared public context — A handing it to B is
  no more than A calling the target on B's behalf, which A could always do). Note, don't gate.
- **Migration scale (D5).** `ß.database` ~429, `ß.id` ~204, `ß.translate` ~86 sites. The
  compatibility window (Phase 1–4 coexistence) and the codemod make it tractable but it is
  genuinely large; the WARN scan keeps it honest and incremental.
- **hooks remain an un-ranked cross-module channel** by design (IoC). Sanctioned, not a leak.
- **Ambient bootstrapping order.** Ambient providers must resolve before consumers; they live
  in early-wave `@boilerplate-general` / core and register via `setCommonContextFunction`.
  Verify no `module.mjs` needs an ambient member before its provider has registered.

## 7. Open items for implementation

1. Exact membership of the ambient floor at the margins (e.g. is `translate` truly reached
   via `ingress`, or ambient? D5 says `ingress` — confirm it doesn't make every UI-touching
   module's graph noisy enough to reconsider).
2. `resolveRunner` scoping mechanism (Symbol-keyed injection vs documented-open).
3. The soft-dependency variant (a soft `ingress` / optional form) for the 37 optional-chained
   sites — returns `undefined` without forcing a load or failing the build.
4. Tie-break file format and where it lives (a core-loaded `ß.*.mjs` rank file vs a plain
   data file read by the scanner).
5. Whether `ß.config` / `ß.selftest` / `ß.store`-as-shared-registry stay free infra (they
   are loader-kinds but global-registry-shaped, not `ß.<kind>.<module>.<name>` business).
6. The `egress` public-surface declaration (D6) — shape and opt-in mechanism — deferred to
   the "tighten later" phase but should be sketched so `resolveModule` is built to accept it.

## 8. Appendix — why the naive designs failed (and why this one doesn't)

The workflow's two surviving adversarial reviews independently broke all three candidate
designs on the same point: free-floating core-loaded primitives (`ß.id`, `ß.basedata`) have
**bodies that read closed business surfaces** (`ß.fun['document-id']` at
`@database-modules/document-id/ß.id.mjs:20,42,53`; `ß.fun.database.withCritical` /
`ß.pattern.basedata` at `basedata/ß.basedata.mjs:84,95-96`) **from class instances and
returned closures that have no module `this`**. Closing the global broke ~12+ hot-path sites
with no migration target — a hard boot break of `@database-modules`, plus an impossible
"call-time Proxy that knows its caller".

The **maximal-ingress / full-context-via-ingress** model dissolves this by construction:
there are no free-floating primitives. `id` lives in `document-id`'s context; inside that
module, reaching `fun/validateId` is ordinary self-access via `this`; from outside it is
`this.ingress('document-id').id`. The special "kernel-primitive tier" stops *existing* rather
than being patched. What remains is the genuinely irreducible kernel (ambient floor +
`resolveRunner`), which is small, named, and auditable — not an open door.
