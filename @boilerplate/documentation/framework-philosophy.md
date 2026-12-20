# Boilerplate v4 — Framework Philosophy

## Core Principle

Modular design for maintainability and structural stability. Each module
is a self-contained building block with its own scope, dependencies, and
node_modules. Modules should be replaceable and removable — if a module
is not needed, the system should work without it.

The goal is a tight, self-contained codebase. Prefer framework-level
solutions over external dependencies. Do not introduce packages unless
absolutely necessary.

## Correctness Over Speed

This is a framework project. Correctness and clarity of design matter
more than speed of delivery. Always prefer an architectural fix over a
hotfix. Plan multi-file changes, present the plan, then execute. Prefer
elegant solutions — the framework is the product.

## Convention Over Configuration

File structure and naming conventions determine behavior. The right
directory is determined by what the code *does*, not where it is
convenient to put it:

- `fun/` — pure sync functions, no I/O, no state, no side effects
- `run/` — async procedures with I/O and business logic
- `store/` — module-scoped state via closures
- `hooks/` — cross-module data collection, results merged
- `config/` — external configuration declarations

Thread targeting follows the same principle: `module@builder.mjs` runs
only in the builder thread, `run@servers/` loads only on server-role
threads. The loader enforces these contracts — async in `fun/` is
rejected, not just discouraged.

## Explicit Dependency Tracking

Cross-module dependencies must be declared, not implied. Reach another
module only through `this.ingress(ß.module.X)`: it resolves the inert
marker to that module's context (`.run.y` / `.fun.z` / `.database(...)`),
records the caller→X edge, and is checked against the pyramid.
`this.impose(value)` is the guard beside it — it verifies a value is
defined (exits 107 otherwise) and returns it, so it declares dependencies
on the still-global service factories (`ß.database`, `ß.id`, …) and
guards what an ingress captured.

There is no `ß.run.otherModule.fn()` to call. The per-module loader
namespaces are **closed** — `ß.run` / `fun` / `store` / `rpc` / `aid`
carry no peer buckets — and a bare cross-module reference fails the boot
(`@system-modules/namespace-scan`, `exit 109`). Hooks (`ß.hooks.*`) and
`ß.config.*` stay global by design: they are inversion of control, not
coupling.

This extends to the frontend: Vue components importing from
`@/other-module/...` create a frontend dependency that must also be
declared with `this.impose(ß.module["other-module"])` in the module's
`module.mjs`.

The dependency graph is not documentation — it is infrastructure. The
build system validates it, the boot gate enforces its acyclicity, and the
framework uses it to detect missing modules.

## Loose Coupling, Tight Contracts

Modules communicate through two mechanisms:

- **Hooks** for loose coupling — multiple modules contribute to the same
  hook name, results are merged. No module needs to know which others
  participate.
- **ingress()** for direct function access — explicit, tracked, and
  pyramid-checked; `impose()` guards that what it captured exists.

Within each mechanism, contracts are strict. A `fun/` function is
guaranteed sync and pure. A `run/` procedure takes and returns objects.
A hook always merges. These guarantees allow the framework to wrap
functions with error handling, context binding, and resource tracking
without per-case configuration.

## Everything is a Callable Function-Object

The database layer is built on one fundamental idea: everything is a
callable function-object with method chaining, where the last method is
usually async and awaitable.

A `Collection` is a function — calling `Collection()` returns the raw
MongoDB collection as an escape hatch. A `Document` is also a function —
calling `Document()` returns the current document data. The wrapper
pattern means Documents are stateful: after `.read()`, the data lives
inside the wrapper and is manipulated through it.

This pattern makes the API chainable, discoverable, and consistent
across all database operations.

## Abstraction Layer Hierarchy

Always use the highest appropriate abstraction:

```
ß.basedata() > ß.database() > ß.db()
```

Each layer adds validation, permissions, hooks, versioning, and audit
trails. Skipping layers means skipping guarantees. The `save()` method
on a basedata Document is not a simple MongoDB write — it runs a full
pipeline: permission check (plus the protected-collection gate),
id-compliance check, mold/validate, audit fields, reference processing,
search-term indexing, content `_hash`, revision bump under a
compare-and-swap filter, version creation, write, hooks, and broadcast.
Bypassing any step leads to inconsistent data.

Uniqueness is deliberately *not* pre-checked: the unique index is the
single source of truth, and MongoDB's E11000 is translated on the
write's catch path. A pre-check would be a race with a second opinion.

Escape hatches exist (`ß.db()`, `Collection()`) for the rare case where
raw access is needed, but reaching for them should be a conscious
decision with a clear reason.

## Self-Describing Document IDs

Every document ID carries its own context. The framework uses UUID v8
identifiers that encode the host, database, collection, timestamp,
thread, and a sequential serial number into a single 16-byte value.
Given only an ID, the system can determine where the document lives —
which server created it, which database and collection it belongs to,
and when it was created.

This means IDs are globally unique not by statistical probability but by
structural guarantee. Two different collections cannot produce the same
ID because the collection identity is embedded in the hash. Two
different servers cannot collide because the server identity is encoded
in the ID. The ID is not just a key — it is a locator.

The practical consequence: a document ID found in a log, a reference
field, or a URL can be decoded without any database lookup. `ß.id(value)`
returns an object that can answer `.database()`, `.collection()`,
`.host()`, and `.timestamp()` purely from the bytes of the ID itself.
References between documents are self-documenting — looking at the
stored value tells you what it points to.

## Fail Fast on Critical, Fail Gracefully on Minor

Three severity levels govern error handling:

- **Ignorable** — catch silently. Expected lookup miss, optional feature
  unavailable. Do not log noise.
- **Application** — log and continue. API call failure, malformed input.
  The system stays up.
- **Critical** — log and exit at startup. Missing dependency, database
  unreachable. Do not run in a degraded state.

Keep the application stable — do not exit on minor problems. But fail
fast on critical issues. If essential functionality is broken, exit
immediately at startup rather than limping along and producing confusing
errors downstream.

## Default-Deny Permissions

All database write operations enforce mandatory permissions via the async
execution context (`ß.context()`). The default is deny — collections
with no permissions configured reject all user writes.

Three bypass paths exist:
- System context via `ß.context.runAsSystem(fn)` — closure-private
  Symbol, never exposed as a value, unforgeable from any code
  including admin-authored vmFunctions. Used by boot steps, timers,
  and RPC handlers for framework-level operations.
- `database-administration` permission — grants full access, assigned
  only to administrators.
- `database-readonly` permission — grants `CollectionDocumentsRead` on
  every collection while denying every other scope. Its default group
  list is empty; grant it deliberately (audit accounts, dashboards,
  agents constrained to observation).

A small allowlist of collections (users, group memberships, login
records, collection definitions, …) sits behind a second gate below the
permission check: even `database-administration` cannot write them
without an explicit `protected-write` grant, every attempt is audited,
and `system.audit_log` is framework-write-only.

User context (permissions, groups, user_id) propagates automatically
through async call chains via `AsyncLocalStorage`. Channel handlers
receive it from the socket session. System operations must explicitly
wrap their work in `ß.context.runAsSystem(...)`; the check at the
gate is `ß.context.isSystem(ctx)`.

## Threading as Isolation

Each thread is a separate child process with its own `ß` namespace.
Threads communicate only through IPC (`ß.emit`, `ß.broadcast`,
`ß.to().emit`) and RPC (`ß.rpc`). This isolation means:

- A crash in a service thread does not take down the system.
- Each thread loads only the modules and roles it needs.
- State in `store/` is per-thread and not shared.

Thread lifecycle controls restart behavior: `essential` threads crash the
system (systemd restarts everything), `service` threads are respawned by the
master with exponential backoff (after repeated fast crashes the master gives
up and the system continues without them), and `task` threads run to
completion. See the Thread Lifecycle table in `@boilerplate/documentation.md`
for the exact backoff contract.

## Declarative Data, Imperative Logic

Collections are defined declaratively through format objects that
describe both the data shape and the UI rendering. Seeding is idempotent —
document definitions in `documents/` directories are preferred over
code-based seeding because they are easier to read, review, and
maintain.

Business logic lives in `run/` procedures. Configuration lives in
`config/` definitions. The framework connects them — modules declare
what they need, and the loader system wires it together.

## The Module is the Unit of Work

When adding functionality, think in modules. A module has a name, a
place in a collection, documentation (`module.md`), and a clear scope.
It owns its dependencies (`npm.sh`), its configuration (`config/`), its
state (`store/`), and its procedures (`run/`).

Keep modules independent but do not reinvent the wheel. Use existing
infrastructure through `this.ingress(ß.module.X)`. If code is truly
module-private, place it in `include/` and reference it from
`module.mjs` — never across modules, never up the tree.

The module file (`module.mjs`) should be minimal — it declares
dependencies, captures imposed functions, and returns context extensions.
The real work happens in the loader directories.

## Collaborative user experience

The framework utilizes bi-directional communication with socketio and the channelio module.
We want to enable realtime collaboration between users and between users and assitants, as such, 
there should be always a single source of truth where the data lives, and a multicast communication to consumer clients.
Any change in data should propagate to all threads, to all users, to all clients, to all consumers connected.

## Programmable buisness logic

vmFunctions implement a custom, per-application per-instance per-current-requirement logic.