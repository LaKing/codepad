# aid - Unified AI/MCP tool loader

> **Execution environment:** The source container is for authoring and offline
> checks only. Framework/application startup, restarts, live CLI, selftests,
> database operations and browser verification belong on the selected devstage
> or production host, never in the source container or through a local mount.
> See `@boilerplate/documentation/deployment-environments.md` for host mapping
> and remote execution. Historical local-run examples do not override this rule.

Loads AI tool definitions from `aid/` directories in modules into the module export registry — the single tool registry serving both AI assistants (chat function-calling) and MCP clients. The loader runs on every thread that has the `servers` role, which includes the dedicated `mcp` thread.

## Contracts

### Registration

`aid/<toolName>.mjs` registers `<module-name>.<toolName>` in the export registry, available as this.aid.<toolName> on its owner and through this.ingress(marker).aid to foreign modules. The tool name is the filename up to the first `@` or `.`. A filename suffix `<toolName>@<thread>.mjs` restricts the file to that thread name. Standard loader directory variants apply (`aid/`, `aid@<thread>/`, `aid@<role>/` — e.g. `aid@mcp/` in `@system-modules/mcp-server`). Subdirectories inside `aid/` are skipped; by convention helpers live in `aid/include/`.

Each loaded file is also symlinked to `ß.RUNTIME.documentation/aid/<module>:<loader>:<file>` (e.g. `runtime/application-documentation/aid/interaction-aid:aid:ui-interaction.mjs`) for discovery; the module is in the name because tool file names repeat across modules. A dotted base name (`tool.extra.mjs`) is skipped with a notice and two files of one tool name are reported in red, as in `run/`.

**Registration is gated by the v1 aid release profile.** `@boilerplate/core/aid-release-profile.mjs` holds the closed allowlist of aid identities (`"<module>.<name>"`) the release ships, and `ß.ModuleManager.registerExports(module, "aid", table)` — the one funnel this loader and `@ai-modules/custom-aids`' dynamic registration both pass through — drops everything else before it reaches the Registry. A withheld aid therefore has no entry at all: `resolveRunner` cannot resolve it (direct calls, `runFunctionTool`), `getModuleExports` cannot (MCP `tools/call` answers `Tool not found`), `listSurface` cannot enumerate it (MCP `tools/list`, the assistant's eligible pool, the personality pickers), and no personality — `{allTools: true}` included — can grant it. There is no run-mode branch. A NEW aid does not register until its identity is added to the allowlist; that omission is fail-closed and deliberate. The file itself stays in the tree, dormant (revoke, not delete). Withheld today: `ui-snapshots.capture-snapshot`, `vmfunctions.vm-function`, `document-seeder.database-seed-write`, and every identity of the `custom-aids` module. (`database.database-delete` was withheld until `assistant-document-authoring` folded `deleteDocument` back into `database.database-write` under the per-collection `CollectionDocumentsRemove` scope; the identity no longer exists.)

### Exports

A function `default` export (the handler) is required; files without one are skipped with an error. A missing `description` logs a notice. Recognized metadata exports:

| Export | Description |
|--------|-------------|
| `description` | What the tool does |
| `instruction` | The tool's GENERIC instruction block — see "Instruction blocks" below |
| `instructionOverrides` | Opt-in model/family/provider-specific instruction text — see "Instruction blocks" below |
| `inputSchema` | JSON Schema object for parameters (preferred) |
| `parameters` | Simple map converted to a schema: `key: "string"` or `key: { type, description, enum, default, required\|mandatory }` |
| `properties` | Legacy property definitions; a static object is converted to a schema, a function is preserved verbatim and resolved by consumers via `ß.jsonify` at listing time |
| `required`, `additionalProperties`, `strict` | Preserved verbatim for legacy consumers |
| `category`, `scope` | Access categories, see below |
| `permission` | Who may use the tool: `"authenticated"` (every active signed-in user), a permission key or an array of keys (any one of them), or absent: administrators only (`database-administration`). A malformed value is logged red and treated as absent. See "Per-user permission" below |

Schema precedence: explicit `inputSchema` wins; otherwise `parameters` is converted; otherwise a static `properties` object is converted. Any further function-valued named exports are attached to the runner wrapped with the module context.

### Instruction blocks

**Each aid owns its own instructions.** How to use a tool well is stated once, in the aid file, next to the code it describes — not in a central registry and not in a personality. The loader registers the text; `@ai-modules/assistant` `include/instructionAssembly.mjs` is the ONE place that formats it, resolves overrides and enforces the size bound (published on the assistant module context as `assembleInstructions`; the audit projection is `ß.run.assistant.listInstructionOverrides()`).

- **`instruction`** is the generic block, delivered to whichever model holds the grant. String, or a function resolved through `ß.jsonify`.
- **`instructionOverrides`** is opt-in, additive and STATIC DATA (never functions — the audit enumeration must be able to report every override with no model in hand):

  ```js
  export const instructionOverrides = {
      "claude-opus-4-1": { reason: "why this model needs different wording", text: "…" }, // supplements
      "claude-*":        { reason: "…", text: "…" },                                     // model family
      anthropic:         { reason: "…", text: "…", replace: true },                      // provider
  };
  ```

- **Resolution order** — exact model id > family key (`"<prefix>-*"`, single trailing `*`, longest matching prefix wins) > provider name. **Exactly one entry applies: the most specific match. Levels are never merged**, so the text a model receives is always exactly one authored string. Default is SUPPLEMENT (appended after the generic block); `replace: true` substitutes it.
- **A `reason` is mandatory.** An override with no `reason` (or no `text`) is not applied and is logged red. That is what keeps the exception set countable and prunable rather than aspirational.
- **Size bound** — 1200 chars per generic block, 600 per override, 16000 for the whole assembled section — the delivered string itself, header line and section separators included, so the assembled text never exceeds the stated bound. Enforced at assembly time only (one point, and it covers function-valued blocks a load-time check cannot see). **An over-cap block is DROPPED, never truncated** — a truncated instruction is a wrong instruction. Aggregate overflow drops whole trailing blocks in the selected order and names them. The total must hold the blocks of all registered aids together, because `{allTools: true}` grants them all; `@ai-modules/assistant/selftest@admin/instruction-full-grant.mjs` fails when the surface outgrows it.
- **Grant-iff-delivered.** Assembly decides the grant: *an aid that declares instructions is granted **iff** its applicable instruction block reaches the model; an aid that declares none is unaffected.* Every drop path above therefore withholds the TOOL as well, so no model is handed a tool whose usage rules were silently dropped. A rejected SUPPLEMENTING override leaves the generic block and the tool intact; a rejected REPLACING one withholds both, because the aid declared the generic text wrong for that model.
- **Authoring rule: an instruction block may not state behaviour the caller cannot observe through the aid's own contract**, and may not promise a guarantee the framework does not enforce. Where the honest sentence is weaker than the obvious one, ship the weaker sentence and record the gap. Review rule, not machine-checked.
- **Every normative sentence must have a selftest that demonstrates it** — a claim without a test is deleted, not defended (owner ruling, `workspace/assistant-aid-instructions/010`). `@database-modules/database/aid/` is the reference implementation; its two blocks are pinned sentence-by-sentence by `@database-modules/database/selftest@mcp/instruction-claims.mjs` (+ `instruction-claims-write@dev.mjs` for the sentences that need a real write).
- **MCP divergence in SHAPE, not in rule.** An MCP session has no system-prompt channel and no model identity, so `tools/list` appends the aid's *generic* block to that tool's `description` and never applies an override. Grant-iff-delivered still holds: an aid whose block cannot be delivered is omitted from the listing.

### Scope and category normalization

`scope` is normalized to a non-empty array with `category` prepended; both default together to `["basic"]`, and `category` defaults to the first scope entry. Authorization is consumer-side:

- **AI assistants** (`ß.run.assistant.getFunctionTools`): membership is decided by the one canonical tool selection (`@ai-modules/assistant` `include/toolSelection.mjs` — `{aids}` / `{scope}` / `{allTools}` / `{}`), not here; there is **no fallthrough**, an unconfigured consumer gets ZERO tools. Instruction delivery can narrow that further (grant-iff-delivered, above), never widen it.
- **MCP server** (`@system-modules/mcp-server`): the union of the tool's `scope` array and `category` must intersect the session's permissions (the token or local ceiling); a `*` permission passes that ceiling. Local sessions get the explicit category list from the `mcp-local-access.json` config defaults. Then the tool's per-user permission must admit the actor (below).

### Per-user permission

`include/permission.mjs` normalizes the `permission` export and holds the one decision. The loader attaches both to the runner as plain properties: `permission` (`null`, `"authenticated"` or a frozen array of keys) and `permits(store)`. `permits` refuses a store without `user_id` and refuses under SYSTEM context. A declared list gives administrators no implicit pass; a list that admits them names `database-administration`. The MCP server calls `permits` with the actor's freshly resolved context on `tools/list` and on `tools/call`, so list and call give the same answer. The runner itself does not enforce it: in-app consumers (assistant personalities) keep their own grant selection. Pinned by `@system-modules/mcp-server/selftest@mcp/aid-permission-declarations.mjs`. `module@servers.mjs` exports the same decision as `permissionGate(declared)` (`{ permission, error, permits }`) on this module's context; `@system-modules/mcp-server` reads it with `this.ingress(ß.module.aid).permissionGate` for its `prompts/*` and `resources/*` entries, so their `permission` declarations mean exactly what an aid's does.

Categories currently in use: `basic`, `data-read`, `data-write`, `system`, `mcp`, `ui-read`, `ui` (`interaction-aid.ui-interaction`, the in-app admin assistant's on-screen tool; `ui-snapshots.capture-snapshot` stays withheld), `selftest` (a `@dev` fixture aid), `report` (`devpanel-reporter.report-issue`: opens a devpanel issue on behalf of the person; granted to the admin assistant's code default, and to any other personality only by naming it or the category, outside every MCP local ceiling), `display` (`conversation-blocks.show-blocks`: shows validated display blocks in the calling chat; `conversation-blocks.ask`: offers a choices or form block the person submits; in-app only, outside every MCP ceiling), plus categories without a registered aid because the release profile withholds their members — `code-exec` (`vmfunctions.vm-function`), `seed-write` (`document-seeder.database-seed-write`) and `custom` (database-defined aids registered by `@ai-modules/custom-aids`) — and `data-delete`, which is now simply EMPTY: its only member's operation moved into `database.database-write` (`data-write`). Values are free-form strings — a tool with a category no consumer lists is simply invisible to scoped consumers, and a scope naming a withheld category expands to nothing.

### Handler protocol

The handler is called with the module context as `this` and a single `$function` argument. The assistant path supplies `{ stamp, name, module, parameters, id, sid }`; the MCP path supplies `{ name, module, parameters, session }` — there is no browser `sid` on the MCP path — plus server-minted `risk`/`expect` for the bound local principal (operator-terminal supervision) (`@system-modules/mcp-server/include/operatorSupervision.mjs`). The handler returns an object whose methods the consumer drives:

- `output(parameters)` — produce the result (both assistant and MCP paths)
- `select(parameters)` / `execute()` — chat-only: ask for a MISSING ARGUMENT in the chat; the answer is bound into the call and `Chat.execute` then runs `execute()`
- `error` — appended to the assistant output when present

**An aid may resolve PARAMETERS; it may not implement its own confirmation gate**
(`assistant-operating-modes`). Two unrelated things used to render as a `select`: "which
language?" — the operation cannot be expressed without a choice — and "really log out?" — the
operation is fully specified and the pause exists only to ask a human whether to proceed. The
first is parameter resolution and is untouched. The second is a CONFIRMATION, whatever it is
called, and it belongs to the server's one risk classifier: a second place deciding whether a
human must approve an action is exactly the drift the one-classifier rule exists to prevent.

Whether a fully-specified call stops for a human is decided **only** by the personality's
operating mode plus `@ai-modules/assistant/include/riskClassification.mjs`, at the execution
boundary, on the resolved and completed call. **Nothing an aid declares about itself is an input
to that decision** — not a `risk` export, not the shape of what it returns, not the name of a
property it says a `select` resolves. An aid may DECLARE a risk class as a hint a later revision
may consult; it may not gate itself, and a self-declared `safe` on a destructively-classified
operation changes nothing. A confirmation-shaped `select` therefore does not reach its effect
under a supervised personality: the answer binds, the completed call is classified, and the gate
mints its own confirmation instead.

A throwing handler is caught by the loader wrapper (logged via `đ`) and yields `undefined`; consumers report that as a failed tool call — it never propagates.

The MCP server lists and calls these tools as `<module>.<toolName>` on the `mcp` thread (port 7900); transport, authentication and OAuth are documented in `@system-modules/mcp-server/module.md`.

### Command aids (`ß.commandAid`)

An aid file may expose some of its module's commands (`@boilerplate-loaders/commands`) instead of writing a handler: `const aid = ß.commandAid({ commands: [...], description, category, permission })`, then `export default aid.handler` and `export const { description, instruction, inputSchema, category, permission } = aid`. The file is ordinary to this loader. The adapter gives `describe`, the SYSTEM and anonymous refusal, the execution-side supervision check, the plan binding (`$function.expect.planHash`), `removalRefused` on every run and `ß.translate`; the module declares `this.impose(ß.commandAid)`. Contracts and the wiring a command aid needs (release profile, risk row, statements): `@boilerplate-loaders/commands/module.md`.

## Pitfalls

- The `@<thread>` filename suffix matches the thread NAME (`ß.THREAD`) only — `toolName@servers.mjs` matches nothing because `servers` is a role; use the `aid@servers/` directory for role targeting.
- Tool names must be unique across all modules for assistant consumption: `eligibleAids` flattens to bare tool names and skips duplicates (and names longer than 64 characters) with a notice. MCP addresses tools as `module.toolName` and is collision-free.
- **An aid's instruction block is a load-bearing part of its grant.** Pushing a block over the 1200-char cap does not degrade the tool to "no instructions" — it withholds the tool. Check the length when editing one; the assembly logs the aid it dropped, and the override audit prints with
  `bash @boilerplate/tooling/cli.sh @admin eval 'return await ß.ModuleManager.getModuleExports("assistant","run").listInstructionOverrides()'`.
- A static-object `properties` export without an explicit `required` export marks EVERY property required.
- Every consumer uses the loader's canonical schema: explicit `inputSchema`, then `parameters`, then legacy `properties`. No consumer may recompute a different precedence.

## Enforced input contracts

The loader owns schema normalization and validation (`include/contract.mjs`).
It uses module-owned Ajv 8 and ajv-formats, installed by `npm.sh`; validation
runs before the aid factory on every invocation, including reconstructed chat
confirmations. Permissions and confirmation gates remain independently enforced
by the consumers. A schema does not grant authority.

Aids registered outside `aid/` directories (`@ai-modules/custom-aids`) build on
the same contract through `ß.createAidContract(resolveSchema)`
(`ß.createAidContract.mjs`), a primitive on every thread their callers declare
with `this.impose(ß.createAidContract)`; `module@servers.mjs`, which runs on
servers threads only, cannot carry it for worker-side tests.
`ß.createAidContract.normalizeSchema` is the schema canonicalisation the contract
applies, published beside it for the tester's `selftest@worker/aid-contracts`.

`getInputSchema()` returns the same canonical object schema advertised through
assistant and MCP discovery. Dynamic legacy declarations are evaluated on
registration, discovery and invocation; each tool retains only its latest compiled
schema. Unsupported/invalid schemas are withheld at registration/discovery and
return `invalid_tool_schema` if they become invalid at invocation. Unknown schema
keywords and formats are rejected, not silently ignored. Async schemas are unsupported.

Invalid arguments return an error result with `code: "invalid_arguments"` before
any factory work. No coercion, default insertion or removal of extra fields occurs.
Errors do not echo parameter values. Root extra properties default to forbidden;
an explicit `additionalProperties` is respected. Simple `parameters` retain nested
schemas and constraints; their `required`/`mandatory` flags become the root required
list. Legacy properties default to all required unless `required` is explicit.

The common wrapper validates assistant, MCP and confirmed invocations. Custom
(admin-authored) aids build their runner on the same `createContract` /
`contract.invoke` pair (`@ai-modules/custom-aids/include/register.mjs`, audit
609), so no registered aid runs a factory on unvalidated input. Factories
should still dispatch operations through explicit maps or switches, never arbitrary
module-context member names. Regression tests cover nested constraints, schema
precedence, dynamic declarations, invalid schemas and zero factory calls on refusal.

Regression placement: `aid-contracts.mjs` live in
`@system-modules/tester@dev/selftest@worker/`. Loader modules are initialized
before selftest registration, so tests placed inside this module are not discovered.
