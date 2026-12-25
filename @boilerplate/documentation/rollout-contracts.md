# Rollout contracts: RPC, IPC events and channels across a mixed-version restart

A quick deploy syncs the files first and restarts the threads after. Between these two points, and while threads restart one after another, old and new code run at the same time. This document describes how the plan of a quick deploy finds the contracts between threads that a change touches, and how it decides what such a mixed state needs. Tools: `@boilerplate/tooling/contract-sites.mjs` (discovery in one file), `contract-inventory.mjs` (the inventory and closures), `contract-plan.mjs` (the rollout and the gate), `contract-format.mjs` (the text). Database formats are contracts too: [format-contracts.md](format-contracts.md) describes their classes, verdicts and gate.

## Contracts and sides

A contract is one wire address with two sides. The first side starts the exchange, the second side answers or receives.

| Contract id | Sides | Discovered from |
| --- | --- | --- |
| `rpc:<module>/<name>` | `caller`, `handler` | a handler file `<module>/rpc[@variant]/<name>[@target].mjs`; a caller `this.rpc.<name>`, `this.ingress(ß.module.<M>).rpc.<name>`, `ß.ModuleManager.getModuleContext("<M>").rpc.<name>`, and aliases of these (`const self = this`, `const m = this.impose(this.ingress(ß.module.M))`) |
| `ipc:<event>` | `emitter`, `listener` | `ß.emit`, `ß.broadcast`, `ß.to(<thread>).emit` with a literal event name; `ß.on` |
| `channel:<module>/<Name>` | `client`, `server` | a client `<module>/{vue,<build>.vue,vue@*}/<Name>.vue`; a server `<module>/{channel,<build>.channel,channel@*,socket}/<Name>.mjs` |

The caller form after the name gives the target: `.<thread>` (one thread), `[ß.THREAD]` (local), `[expr]` (computed), a direct call (every thread) or an access. An optional chain (`?.`) marks the caller optional. A site on the master (`@boilerplate/core/`, `@boilerplate/starter.mjs`) is part of the contract, but every change there is a full restart.

Run `node --expose-internals @boilerplate/tooling/contract-plan.mjs inventory [--registry <file>] [--json]` from a project root to print every contract with its sites and, with a registry, their threads. Each contract also names what its wire shape depends on: `depends closure` lists the closure files of all its sites (request, reply and payload), `depends transport` the transport files of its kind (serialization and error semantics). The `--json` form carries the same sets as `dependsOn: { closure, transport }`.

## Closures: what makes a site changed

A site is changed when a file of its closure is in the change set. The closure of a site file holds, transitively:

1. its static relative imports;
2. the `fun/`, `run/`, `store/` and `commands/` files it reaches through `this.<kind>.<x>`, `this.ingress(ß.module.M).<kind>.<x>` and `getModuleContext("M").<kind>.<x>`;
3. the entry files of its own module (`module.mjs`, `module@*.mjs`) with their imports, because a handler reads members that the entry supplies;
4. the publisher file `<collection>/<module>/ß.<name>.mjs` of every `ß.<name>` it reads;
5. for a `.vue` client, the relative imports of its `<script>` blocks.

The transport files of the kind are part of every closure of that kind: `@boilerplate-loaders/rpc/`, `@boilerplate/core/child-process-ipc.mjs`, `@fastify-modules/channelio/` and `@fastify-modules/socketio/`. A change there changes both sides of every contract of the kind.

A file can have one of three fates in a change set:

-   **in a closure:** the sites whose closure holds it are changed;
-   **unattributed:** a changed code file in a collection that is in no closure (a hook, a file read through `files.includes`, a component that a build reaches only through an alias or a global registration). The plan prints `contract unattributed <path> [<threads>]`. Every site on those threads counts as possibly changed, on those threads only. A changed `.vue` file, or any file in a `vue` directory, marks the client sites of every frontend build that its directory feeds. It marks other sites only when a file outside the frontend imports it;
-   **removed:** a removed code file is a full restart reason, because the deployed loaders are not evaluated. A removed site file also marks its side of its contract as changed.

**Important: the entry-file rule and the unattributed rule over-approximate.** They count a site as changed when a file _could_ change it, not when it does. A `coordinated` or `full` result is therefore the safe default and not a proof of a real incompatibility. To narrow a false result, move the shared code into a file that the closure follows (an import or a `fun/` file), or give `@contract-compat` evidence.

## Tags

Write a tag as a line comment in the code that owns the contract, so the tag changes with the code.

-   `// @contract <id> <side>` declares a site that discovery cannot read, for example a computed operation name. Put it on the line above the call; a run of tags covers the first line after the run. The unresolved site on that line is then not reported.
-   `// @contract-none <reason>` states that the next line holds no contract (for example `e.rpc` on an error descriptor). Its unresolved site is not reported.
-   `// @contract-compat <id> <side>-first|any-order from=<fp>[,<fp>]` is evidence that the stated order is safe, from the deployed state that has the fingerprint `<fp>`. `handler-first` means: start the new handlers first, and the old callers keep working against them.
-   `// @contract-external <id> required <who>` states that clients outside this tree (a kiosk, a script) use the contract. A changed contract with such a tag and without `<server>-first` or `any-order` evidence is refused.

**The fingerprint** is the first 12 hex digits of the SHA-256 over the sorted lines `<path> <sha256|absent>` of the contract's path set (all its closures plus its transport files), read against a receipt's files map. The plan prints it as `fingerprint <deployed> -> <candidate>`. Read the deployed fingerprint from `bash @boilerplate/tooling/quick-deploy.sh . <deployment> --plan` for the deployment you deploy to. It belongs to that deployment's receipt: evidence for another deployment's fingerprint is stale, the plan prints `stale evidence`, and the contract is coordinated.

Unresolved sites must not exist in the framework (`@`) collections: `test-contract-inventory.mjs` fails on any of them. Fix the discovery in `contract-sites.mjs` or add a tag.

## Decision order

`rollout()` decides in this order; the first rule that applies sets the action.

1. **refuse:** a non-optional caller or client of a changed contract has no handler or server in the candidate; a `@contract-external` contract changed without valid evidence.
2. **full:** an advisory refusal: with a registry, a caller that targets a thread (`.name.<thread>`) on which no handler file applies (the gate has no registry and does not check it); the reload planner answers full or with an error; a removed code file; an unresolved site in a changed file or of a kind with an affected contract; a changed participant on the master; a changed site whose threads are unknown; in development, a changed channel client while the Vite dev server runs (`ß.VITE_SERVE`; an unknown answer counts as running), because it serves the synced tree before any restart, without `client-first` or `any-order` evidence.
3. **per contract**, from the changed sides only: one side changed, no constraint (every mixed state is the start or the end state); `any-order` evidence, no constraint; `<side>-first` evidence, the threads of that side must be ready before the threads of the other side restart; both sides changed without evidence, the threads of both sides form a coordinated group. A contract whose changed sites restart on one thread at most forms no group, because that thread takes both sides at once. An ordering cycle is a coordinated group too.
4. **waves:** the reload planner (`reload-plan.mjs plan()`) runs again with the site files of changed sites whose threads it did not restart yet, and with the ordering edges added to its registry copy's `dependency` field. A manual thread and a task that the planner defers are never added.
5. The action is the first that applies of `refuse`, `full`, `coordinated`, `mixed-wave` (the restart set is not empty) and `none`. The quick deploy restarts the waves only for `mixed-wave`. `full` and `coordinated` restart the whole service.

Without a thread registry only refusals are decided; any other result reads `rollout unknown`.

## Reading the plan

The contract lines follow the per-path lines of the plan ([deployment-environments.md](deployment-environments.md), "The plan of a quick deploy"):

-   `contract <id>: changed <sides>, fingerprint <deployed> -> <candidate>`, then one line per site: its side, `file:line`, its threads, and `changed (<closure path>)` or `unchanged (...)`. Unchanged counterparts are listed too, because an unchanged caller still talks to a changed handler.
-   `contract unattributed <path>`, `contract include <thread>: <reason>`, `contract refusal: <id>: <reason>`, `contract advisory refusal (...): <id>: <reason>` (the gate does not check it, so the quick deploy does not stop; the action reads `full`), `contract also full: <reason>`.
-   `rollout <action>[: reasons]`, then for `mixed-wave` and `coordinated` the transitions: `sync` (the files land before any restart, and readers that read again see the new files), `wave <k>`, `ready-before-peers`, `coordinated`, `clients <build>` (open tabs keep the old bundle until they reload; only a removed channel or handler answers `unknown_channel` or `unknown_handler`, a changed payload reaches the new server unchecked) and `ipc` (an event sent to a thread while it restarts is lost, without an error at the sender).

## The gate

The plan decides what restarts; the gate decides whether the deploy may go out. `quick-deploy.sh` runs `contract-plan.mjs gate --image <candidate image> --candidate <receipt> --deployed <receipt|missing>` after the quick blockers and before the upload. The gate has no thread registry, so it decides only refusals; an unattributed change counts every contract as affected. Exit `0`: no refusal. Exit `1`: one `contract refusal:` line per finding, and the deploy stops with the full release command. The gate runs under `timeout --kill-after=5` with the planning steps' limit (`QUICK_PLAN_TIMEOUT_SECONDS`, default 120). Any other exit, a timeout included: `contract gate did not run`, and the deploy stops too. The full release is not gated: it stops every thread before the sync, so no mixed state exists. Exit `3`: a database definition may have changed, and the gate needs the live formats; `quick-deploy.sh` reads them once and runs the gate again with `--formats` ([format-contracts.md](format-contracts.md), "The gate").

## Limits

-   Discovery is static. An RPC name or an event name built at run time is an unresolved site until a tag declares it.
-   IPC events carry no reply; a lost event is reported as a transition, never as a refusal.
-   The unattributed rule catches only a changed file that is in no closure. A changed file inside some closure marks only the sites whose closures hold it, even when it also changes another contract through a path the closures do not follow.
-   An open tab with the old bundle gets `unknown_channel` or `unknown_handler` only when its channel or handler is gone. When the channel stays and its payload changed, the old client and the new server exchange messages without an error; only a reload or `server-first`/`any-order` evidence makes that state safe.
-   The fixtures prove the decisions offline (`test-contract-plan.mjs`); the real tree is checked by `test-contract-inventory.mjs`. The order of restarts on a live deployment is proved only by a deploy to a dynamic stage instance.
