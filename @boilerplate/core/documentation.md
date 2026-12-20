# @boilerplate/core - Kernel component reference

> **Execution environment:** The source container is for authoring and offline
> checks only. Framework/application startup, restarts, live CLI, selftests,
> database operations and browser verification belong on the selected devstage
> or production host, never in the source container or through a local mount.
> See `@boilerplate/documentation/deployment-environments.md` for host mapping
> and remote execution. Historical local-run examples do not override this rule.

The members of the kernel's components, as tables: BootManager, ModuleManager (with the aid release profile), CoreLoader and the import function. Everything else about the kernel is in `@boilerplate/documentation.md`: the boot order (§ Boot order), the global namespace (§ Global Namespace), the module context (§ The Module Context), threads, roles and ports (§ Threading), the environment and the runtime layout.

## Core Components API

### BootManager

Manages ordered boot sequence for each thread.

```javascript
// Register boot step in module.mjs — do NOT await (resolves during boot, not here)
export default async function() {
    this.bootstep(100).register(async function initSomething() {
        // Initialization code — runs during boot sequence
    });
}
```

| Method | Returns | Description |
|--------|---------|-------------|
| `register(options)` | `Promise` | Register a boot step |
| `bootSequence()` | `Promise` | Execute all registered steps in order |
| `getLastStep()` | `Object` | Get last executed step info |

### ModuleManager

Central module management.

| Method | Returns | Description |
|--------|---------|-------------|
| `loadRepositories(repos)` | `Object` | Load module collections from repositories |
| `getModuleContextForResource(module, file)` | `Object` | Get context for specific file |
| `registerModuleLoader(name, fn[, options])` | `void` | Register a module loader, optionally restricted to its named directory |
| `setCommonContextFunction(fn)` | `void` | Add function available in all contexts |
| `listModules()` | `string[]` | List all loaded module names |
| `getModuleContext(module)` | `Object` | Get module context |
| `setModuleContext(module, context)` | `void` | Merge keys into a module's context — `Object.assign` onto the live object, never a replacement (see § Module Context) |
| `listRelations()` | `Function[]` | Get module dependency relations |
| `registerExports(module, kind, table)` | `Object` | Funnel every loader-registered surface into the Registry |
| `getModuleExports(module, kind)` | `Object` | Read a module's registered surface |
| `resolveRunner(loader, module, name[, thread])` | `Function` | Data-driven resolver (RPC targets, pattern dispatch, aid execution) |
| `listSurface(kind)` | `Object[]` | Enumerate a kind across all modules (the AI tool catalog) |
| `shippingAidIdentities()` / `withheldAidIdentities()` / `withheldAidModules()` / `aidReleaseDenial(m, n)` | — | The v1 aid release profile, read-only |
| `withheldAidDeclaration(module, name)` | `string[] \| null \| undefined` | A withheld identity's declared ARGUMENT NAMES — a fresh copy, never the schema object and never the runner |
| `getGatedModules()` | `Object[]` | Modules skipped by `@dev`/`@prod` folder targeting this run — a fresh copy of `{repository, collection, module, mode}` rows, recorded (not loaded) so the data footprint can be reconciled away |

The table above enumerates every member the ModuleManager factory returns; a
new returned member belongs in it.

By default the manager calls a registered loader for every module. A loader
whose first operation is to return when `this.folders` lacks the exact
registered name may opt into `{ requiresDirectory: true }`. The manager checks
the current folder list in registration order, before creating the resource
context and timeout. It resolves directory links during the original scan.
Register each targeted spelling separately, including any `@<thread>` suffix.
Keep the default for loaders that initialize per-module state even when their
directory is absent.

#### The v1 aid release profile

`core/aid-release-profile.mjs` holds the closed allowlist of aid identities
(`"<module>.<name>"`) the release ships, and `registerExports` enforces it for
`kind === "aid"`: an identity that is not on the list is **not registered**.
That is the whole mechanism — being registered as an aid IS the reachable
surface, since `resolveRunner` (direct calls), `getModuleExports` (MCP
`tools/call` by caller-supplied name) and `listSurface` (MCP `tools/list`, the
assistant's grant pool) all read this Registry. There is no run-mode branch and
no stub: withheld means absent, in every mode. Unknown identities are denied by
omission (fail-closed), so a new aid stays inert until its line is added — the
review event the profile exists to force. See `@boilerplate-loaders/aid/module.md`
for the consumer view and `@ai-modules/assistant/module.md` for the grant view.

**The one thing a denial keeps: names.** "Revoke, not delete" means a withheld
aid's source stays in the tree and is classified in advance, so a later line on
the shipping list is a grant decision and not also a classification decision.
Checking those advance descriptions against the aid's real input shape needs the
shape, so `registerExports` copies a denied identity's declared ARGUMENT NAMES
into a side table and drops everything else — no runner, no schema object, no
Registry entry, no listing, no grant. `withheldAidDeclaration(module, name)`
reads that table:

| Returns | Meaning |
|---|---|
| `string[]` | The identity's declared property names, a fresh copy per call |
| `null` | The aid loaded here and declares no properties |
| `undefined` | The aid's module did not load on this thread — nothing was seen |

A name list resolves nothing and invokes nothing, so it is a declaration and not
a capability; the release gate is unchanged by it. The names come from the aid's
OWN file load (`inputSchema.properties`, else the legacy `properties` export),
and the first READABLE sighting wins: something that re-offers a denied identity
later — `@ai-modules/assistant/selftest@servers/release-profile-registry.mjs`
stubs every withheld name to prove the funnel refuses it — never overwrites a
declaration that was read, and only ever fills one that could not be. The
consumer is the coverage check in
`@ai-modules/assistant/selftest@servers/risk-classification.mjs`, which compares
each withheld row's `shows` ∪ `OMITTED` partition against this list.

### CoreLoader

Loads a module's `ß.<name>.mjs` files into the global namespace. What a file publishes (an anonymous default export is called and its result published, a named function is published as it is, named exports become properties) and what happens when two files claim one name is in `@boilerplate/documentation.md`, Global Namespace.

### Import Function

```javascript
// Usage: ß.import.call(context, ...pathParts)
const exports = await ß.import.call(
    { repository, collection, module, file },
    repository, collection, module, 'file.mjs'
);
```
