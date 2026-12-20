# mcp-server - Core MCP server with HTTP Streamable transport (local-only by default)

> **Execution environment:** The source container is for authoring and offline
> checks only. Framework/application startup, restarts, live CLI, selftests,
> database operations and browser verification belong on the selected devstage
> or production host, never in the source container or through a local mount.
> See `@boilerplate/documentation/deployment-environments.md` for host mapping
> and remote execution. Historical local-run examples do not override this rule.

Core MCP (Model Context Protocol) server exposing the `ß.aid` tool surface over an HTTP Streamable transport. By default it allows only local (localhost) access; the `mcp-remote` module extends it with OAuth 2.1 for remote access.

## Thread

Runs on a dedicated `mcp` thread for isolation from the application servers. The
thread itself (name, port, TLS, logging prefix) is defined by a **thread module**,
not by `mcp-server` — `@system-modules/mcp-thread` in the framework (default port
7900), or the app's own thread config in a deployment (codepad's `codepad-thread`
defines its own, TLS off). `mcp-server` ships
no `threads.mjs` of its own.

The `mcp` thread's port is **FIXED**, and it falls out of the framework's
fixed-vs-dynamic rule rather than out of a list: it declares `tls: false`, a
plaintext listener that local clients address directly and a priori —
`.mcp.json`, an editor's MCP config, `@ai-modules/claude-code/config/claude.mjs`'s
`mcp_url` skeleton.

**Reachable through the proxy.** The proxy picks each upstream's scheme from the
thread's `roles.servers.tls` declaration: `http://localhost:<port>` for
`tls: false`, `https://localhost:<port>` otherwise
(`@fastify-modules/proxy/include/upstream.mjs`). So `https://mcp.<domain>` reaches
this thread over loopback plaintext, with `boilerplate-host` forwarded. A proxied
request is never admitted by the local validator (it refuses `boilerplate-host`);
it needs OAuth from `@system-modules/mcp-remote`. `/mcp/health` answers through
the proxy too. `@system-modules/mcp-remote/selftest@mcp/proxied-reachability.mjs`
pins both paths. A
second instance in the same container moves it with `PORT_MCP` (entry config or
`.env`); the in-tree consumers read `ß.mcpServer.port` / `ß.thread.port("mcp")`,
never a literal. See `@boilerplate/documentation.md` § "Ports — acquired, not
declared".

## Transport

### HTTP Transport

- Endpoint: `POST /mcp`
- Authentication: `ß.mcpServer.validateRequest()` - local-only by default
- Protocol: JSON-RPC 2.0 over HTTP
- Health check: `GET /mcp/health` (reports live session count)

### Relation entry snapshot

The `/mcp` routes declare `config: { relationPrepare: false }`: their HTTP actor is identity-only. `include/toolServer.mjs` takes the snapshot (`ß.context.invocation.prepare()`) inside `refreshAmbientActor`, for the refreshed actor and before the aid runs, and `include/surfaces.mjs` does the same before it calls a prompt or resource hook, so a relation change during the tool call is not observed (database documentation, "Relation rules").

### One server per session

The transport builds a **fresh** `McpServer` per session via `await ß.mcpServer.create()`
and connects it to that session's transport (retained in the session entry). The
factory is async: it composes the session's `initialize` instructions, so the route
calls it inside the request's actor context, before the transport is connected (a
throw there leaves no session behind). A
single shared server must never be connected to multiple transports: the SDK's
`Protocol` keeps one `_transport` reference, so a shared server routes every reply
to the most-recently-connected transport, bleeding one client's responses into
another's stream. Tool handlers hold no per-session state — they read the caller's
auth from `extra.authInfo`, so the same factory serves local and OAuth sessions
with the correct per-session tool filtering.

### Actor identity — the route establishes a non-system principal

The `/mcp` route establishes the authenticated actor for each owned dispatch.
Local tokens name their bound service account; OAuth tokens name the consenting
user. Both run with identity-only context and freshly resolved permissions,
never SYSTEM. Missing principal providers or inactive accounts refuse admission.

`invokeAidTool` refreshes ambient actor grants around aid construction and output.
Its session view is only a routing hint: user_id plus seeAll derived from the
explicit user-impersonation permission. Screen interactions independently require
own-user tab ownership even when that permission is present.

There is no marker, token or session shape that selects SYSTEM, so there is nothing
for an exported entry point to hand out: `ß.mcpServer.validateRequest` returns three
inert plain values and `ß.mcpServer.create()` driven outside the route confers
nothing — not even when the validator's own session is presented to the factory as
the SDK's `authInfo`. `@system-modules/mcp-principal/selftest@mcp/transport-actor.mjs` pins both
directions, and `mcp-principal/selftest@mcp/transport-actor-oauth@dev.mjs` pins row 5 (an OAuth-shaped auth result
executes as the named user, with grants re-read from the user record per request).
The OAuth suite is `@dev`-gated because it needs a user fixture; the write-free legs
run everywhere, production included.

## `tools/list` carries each aid's instruction block in its description

An MCP client is the consumer with the least context about this application and the
protocol gives it no system-prompt channel, so `tools/list` appends the aid's
**generic** instruction block (`@boilerplate-loaders/aid/module.md` — "Instruction
blocks") to that tool's `description`, which is the only text MCP carries. This is
the one intentional divergence in delivery SHAPE; the rules are unchanged:

- model-specific overrides never apply here — an MCP session has no model identity;
- grant-iff-delivered still holds — an aid whose block cannot be delivered (over cap,
  unresolvable) is **omitted from the listing** rather than served with a bare
  description;
- scope filtering is unchanged and happens first.

The formatting, the cap and the drop rules have one implementation
(`@ai-modules/assistant` `include/instructionAssembly.mjs`, reached here as
`this.ingress(ß.module.assistant).assembleInstructions`), so this path cannot drift
from the assistant path. The member is read per call, not captured at init — this
module may initialise before the publisher does. The `assistant` module is an
**optional** dependency: without it (e.g. codepad) instruction assembly is skipped
and tools are listed with their bare descriptions.

## Server instructions, prompts and resources

Modules contribute the MCP `initialize` instructions, `prompts/*` and `resources/*` through three hooks. The framework server does not change for a new contribution. Put the handler files in the module's `hooks@mcp/` directory: the MCP server runs on the `mcp` thread only. The implementation is `include/surfaces.mjs`.

### `mcpInstructions`: the `initialize` instructions

```javascript
// hooks@mcp/mcpInstructions.my-app.mjs
export default function () {
    return { "my-app": "Archive documents; never delete them. Answer in the user's language." };
}
```

- The server calls the hook once for each new session, and sends the result in the `initialize` result as `instructions`.
- It joins the non-empty string values in hook order, with a blank line between them. It ignores every other value.
- If nothing remains, the server sends a safe default (`DEFAULT_INSTRUCTIONS`). The default names no application.
- The hook runs as the session's actor (see "Security contract"), so it can read `ß.context.get().lang`.
- Every session of that actor receives the text. Do not put secrets or another user's data in it.

### `mcpPrompts`: `prompts/list` and `prompts/get`

```javascript
// hooks@mcp/mcpPrompts.my-app.mjs
export default function () {
    return {
        "my-app.summarize-order": {
            title: "Summarize an order",
            description: "Writes a short summary of one order.",
            arguments: [{ name: "order", description: "The order number.", required: true }],
            permission: "authenticated",
            category: "data-read",
            get: async (args) => "Summarize order " + args.order + ". Read it with database.database-read first.",
        },
    };
}
```

- The key is the prompt name. Use `<module>.<name>`: the hook merges results with `Object.assign`, so a later handler replaces an entry with the same key.
- `get(args)` returns a string, which becomes one user text message, or a complete `{ description?, messages }` result.
- The server refuses a call without a `required` argument with `InvalidParams`.
  An unknown resource, an unknown prompt or a missing required argument produces an MCP refusal at the SDK boundary.
  Exceptions from contributors and malformed results remain application faults in the actor runner.

### `mcpResources`: resources and resource templates

```javascript
// hooks@mcp/mcpResources.my-app.mjs
export default function () {
    return {
        "my-app-today": { uri: "my-app://today", mimeType: "text/markdown", permission: "authenticated", category: "data-read", read: async () => "# Today\n…" },
        "my-app-order": { uriTemplate: "my-app://order/{id}", permission: "authenticated", category: "data-read", read: async ({ uri, variables }) => "Order " + variables.id },
    };
}
```

- An entry has exactly one of `uri` (served by `resources/list`) or `uriTemplate` (served by `resources/templates/list`). Use a URI scheme that your module owns.
- `resources/read` first looks for an entry whose `uri` is the requested URI. Then it tries the templates (RFC 6570, the SDK's `UriTemplate`).
- `read({ uri, variables })` returns a string, which becomes one text content with the entry's `mimeType` (default `text/plain`), or `{ contents: [...] }`.
- Optional fields on every prompt and resource entry: `title`, `description` and `mimeType` (resources only).
- The server skips a malformed entry and reports it once in the log. An entry is malformed when it has no `get`/`read` function, or it has both or neither of `uri` and `uriTemplate`.

### Security contract

The handlers run under the same non-SYSTEM per-user boundary as `tools/call`:

1. **Actor.** Every one of the five request handlers and the instruction composition runs inside `refreshAmbientActor`. That function re-reads the grants of the actor that the `/mcp` route put in ambient context: the bound local principal or the OAuth user, never SYSTEM. Next, `ß.context.invocation.prepare()` takes the relation entry snapshot. Only after that does the server call the hook and the entry's `get`/`read`. Contributors read the actor from `ß.context.get()`. They never receive the session (`extra.authInfo`).
2. **Authorization.** The server serves an entry only when both conditions are true:
    - The session's category ceiling admits the entry's `category` (default `"basic"`). This is the same `hasScope` as tools (`include/scope.mjs`).
    - The entry's `permission` admits the freshly resolved actor.

    `permission` is the aid vocabulary (`@boilerplate-loaders/aid/include/permission.mjs`), decided by the aid loader's own `permissionGate`:
    - `"authenticated"`, a permission key, or an array of keys;
    - absent or malformed: administrators only;
    - SYSTEM context: always refused.
3. **One decision for listing and direct access.** The list handlers leave out every entry that the actor may not use. `prompts/get` and `resources/read` call the hook again and decide again: they never trust a listing. The server refuses an unknown name and an unauthorized name in the same way, so a direct call reveals nothing that the listing hides:
    - `prompts/get`: `InvalidParams`, `Unknown prompt: <name>`;
    - `resources/read`: `-32002`, `Resource not found: <uri>`.
4. **No session, nothing.** A dispatch without a session gets empty lists and refusals.
5. **A refusal is not a fault.** A refused `prompts/get` (`-32602`) or `resources/read` (`-32002`) is a protocol reply to the client. The server writes no error line for it, so it makes no devpanel report. These are faults, and each one is reported with `đ`:
    - A hook handler throws. The hook loader reports it and skips that handler. The entries of the other handlers are still served, so the client can get an ordinary refusal.
    - An entry's `get` or `read` throws, or returns a malformed result. The actor runner reports it, and the request fails (`-32603` for an error without a code of its own).

The server declares the `prompts` and `resources` capabilities without `listChanged` or `subscribe`: it sends no such notifications. Selftests:
- `@system-modules/mcp-principal/selftest@mcp/prompts-resources-oauth@dev.mjs` uses a colleague and an administrator over the real route, with the tester's fixtures (`@system-modules/tester@dev/hooks@mcp/`), and shows that a refusal writes no error line;
- `selftest@mcp/mcp-surface-contract.mjs` covers the default instructions, the no-session refusal, and the difference between a refusal and a fault. It runs on every deployment.

## Pitfalls

- **A hook without a handler is not an error.** A composition where no module contributes serves the default instructions and empty lists. A handler outside `hooks@mcp/` (for example in `hooks/` on another thread) never reaches the server: the hooks run on the `mcp` thread.
- **Missing token: one line, from the mcp thread, red unless the instance is ephemeral.**
  Without `secrets/mcp-local-token.json` local admission is off: every `/mcp`
  request is refused (nothing is invented, no blueprint is written) and the real-route
  selftests skip. The definition is in `config@mcp/`, so only the mcp thread loads
  it and reports the absence, once per boot:
  - **Deployment** (devstage, production, anything not declared otherwise): an
    error, `Config read refused for mcp-local-token.json: local MCP admission is off
    until provisioned: …`, caught by verify.sh's red scan. A present but unreadable
    or invalid file is an error on every instance.
  - **Ephemeral instance**: an instance whose starter exported
    `BOILERPLATE_INSTANCE=ephemeral` (a devpanel test drive with an empty instance
    state) logs a notice, `Config mcp-local-token.json not provisioned: ephemeral
    instance, …`. The kind is `ß.EPHEMERAL_INSTANCE`
    (`@boilerplate/core/instance-kind.mjs`), captured before `.env` and the entry
    file, so an instance cannot declare it about itself. Decision (owner,
    2026-11-06): no file-based signal tells a clean test instance from a
    deployment that lost its token (run history fails after legacy runtime
    adoption, and releases do not run `install.sh`), so the test instance declares
    itself and every deployment stays loud. A drive-local token was rejected: a
    provisioned token is unbound until `mcp-principal create`, which needs the
    database, and an unbound token turns `transport-actor` from skipped into failed.
  - **Provision:** as the runtime user in the instance root,
    `node @boilerplate/tooling/mcp-token.mjs provision`, then
    `bash @boilerplate/tooling/cli.sh @mcp mcp-principal create` and an mcp-thread
    restart (`cli.sh @worker restart mcp`). `install.sh` runs the first step; a valid
    token is never overwritten.
  The thread reads the token from `ß.config["mcp-server"].localToken`; it is
  `undefined` on every other thread by design.
- **The session-owner harness runs `module@mcp.mjs` with a context double.**
  `selftest@worker/include/sessionOwnerHarness.mjs` calls the default export with
  its own `this` (`bootstep`, `impose`) and a stub `ß`. A new `this.<member>` the
  entrypoint uses before its boot steps must be added to that double, or
  `screen-mcp-session-owner` fails with `Command failed: … runSessionOwnerHarness`
  (the child's TypeError). Its `impose` passes the value through.
- **Sessions are in-memory and stateful.** They live in a Map on the mcp
  thread, keyed by `mcp-session-id`. Any restart of the mcp thread wipes them,
  so every connected client gets `404 Session not found` and must reinitialize.
  Never restart the mcp thread while an MCP client (e.g. a headless authoring
  agent) is mid-session unless you mean to drop it.
- **Long-lived idle connections are kept alive by a heartbeat, NOT by disabling
  timeouts.** An LLM MCP client sits idle for minutes between tool calls. The
  server's keep-alive / request timeouts are LEFT AT THE NODE/FASTIFY DEFAULTS
  (keepAliveTimeout 72s) so an idle POST socket closes cleanly and the client
  reconnects transparently — see "Do NOT zero keepAliveTimeout / requestTimeout"
  below. ONLY the long-lived standalone `GET /mcp` SSE socket is exempted with
  `setTimeout(0)` + TCP keepalive (it must stay open for server→client
  notifications), and it is held open by a 15s `: keepalive` comment frame.
  Globally zeroing the timeouts was tried and removed all recovery paths (a
  wedged response hung the client for 22 minutes) — do not reintroduce it.
- **POST responses are plain JSON, not SSE** (`enableJsonResponse: true` on the
  transport). The SDK default answers a POST request with a per-request SSE
  stream; we force a single `application/json` body instead — simpler, more
  robust delivery (write + end, no SSE framing pushed through `reply.hijack()` +
  the `@hono/node-server` bridge). Only the standalone `GET /mcp` stream is SSE
  (server→client notifications + the heartbeat below).
- **The standalone GET SSE stream needs a heartbeat.** The MCP SDK (1.25.x)
  sends no keepalive on the long-lived `GET /mcp` stream. A silent stream looks
  dead to the client, which tears down and reinitializes — so the GET handler
  writes a `: keepalive` SSE comment frame every 15s. Comment frames (lines
  starting with `:`) are ignored by SSE parsers and safe to interleave. This is
  the fix for the *original* idle-drop.
- **Do NOT zero keepAliveTimeout / requestTimeout.** An earlier attempt set both
  to 0 to "stop idle-drops"; it instead removed every recovery path — a lost or
  wedged response then hung the client forever (a 22-minute stall), and idle
  half-dead keep-alive sockets accumulated. The heartbeat is the real idle-drop
  fix; leave the Node/fastify defaults (keepAliveTimeout 72s) so idle POST
  sockets close cleanly and the client reconnects transparently (its
  heartbeat-kept session survives). Root-caused by instrumenting the route and
  driving the real client through read/write runs — both deliver every response
  cleanly; the catastrophic failures were the timeout-zeroing, not the SDK path.
- **A client-side drop does not reliably fire `transport.onclose`.** Orphaned
  sessions would accumulate, so a reaper sweeps sessions idle past 30 min,
  keyed on `lastActive`. Critically, `lastActive` is refreshed by the GET-stream
  heartbeat (every 15s), so the reaper never evicts a session that is holding a
  live SSE stream — only genuinely-dead POST-only sessions reap. (Reaping by
  request-arrival alone would force-close a live-but-quiet session during a long
  client think — the cause of a "worked for a while, then fully disconnected"
  drop.) Watch `GET /mcp/health` → `sessions`: a steadily climbing count with
  one active client means reconnect churn (a timeout/heartbeat gap somewhere).

## Tool Registration

Tools are served from the unified `ß.aid` namespace. Each tool has a normalized
`scope` array and `category`, and a per-user `permission` declaration
(`@boilerplate-loaders/aid/include/permission.mjs`). `tools/list` and `tools/call`
use ONE check, `authorized` in `include/toolServer.mjs`:

1. the tool's categories overlap the session's categories. These are the token or
   local ceiling, the same for every user of that scope or token;
2. the tool's `permits(store)` admits the actor, with the store re-read from the
   user and group records by `refreshAmbientActor` on every listing and every call.

So a regular colleague sees and calls the `"authenticated"` aids only; system and
developer aids need `developer` or `database-administration`; schema authoring
(`database.collection-definition`) needs `developer`; an aid with no declaration is
for administrators only. The call path checks on its own, inside the refresh and
before anything is prepared or minted, and answers `Access denied for <name>`. A
grant removed between two requests is gone on the second. Selftests:
`selftest@mcp/aid-permission-declarations.mjs` (the declaration table and the
decision) and `@system-modules/mcp-principal/selftest@mcp/aid-authorization-oauth@dev.mjs`
(colleague, administrator and developer accounts over the real route).

```javascript
export const category = "data-read";
// loader normalizes this to:
// tool.category === "data-read"
// tool.scope === ["data-read"]
```

**What may be served at all is decided BELOW this module**, by the v1 aid release
profile (`@boilerplate/core/aid-release-profile.mjs`): a withheld aid never
registers, so `tools/list` cannot enumerate it and `tools/call` answers
`Tool not found` for its exact name. That second path is why the profile is
enforced at registration and not here — `tools/call` resolves a caller-supplied
name through `getModuleExports`, independently of the listing, so hiding a tool
from the list would deny nothing. The local transport uses an explicitly bound principal, and it must still
prove registration-level denial: `selftest@mcp/release-profile-mcp.mjs` calls every withheld identity
by name over the real route and requires the refusal.

Localhost access is controlled by `config/mcp-local-access.json`. The default
local permissions are explicit categories, not a wildcard: `basic`, `data-read`,
`data-write`, `system` and `mcp` — **this list IS the declared operator allowlist
for surface 7 and the same selftest pins it exactly**. `ui`, `custom` and
`seed-write` were removed with the release profile (their aids no longer exist as
identities); the high-trust `code-exec` category was never included. An operator
whose `config/mcp-local-access.json` predates this change still holds the wider
list and will fail that pin until the file is narrowed — which is the review
event, not a bug. Set `enabled: false` to disable local MCP access.

`hasScope` (`include/scope.mjs`) answers **false for a missing session**: no session, no tools, prompts or resources. It used
to answer `true`, which made an unauthenticated dispatch the widest caller on the
transport. Every real request carries a session (the route 401s otherwise), so
the branch only ever fires when one failed to survive to the handler.

A tool that executes arbitrary code must use `category = "code-exec"` and should
also carry its own module policy switch. For vmFunctions this is now moot on the
tool surface — `vmfunctions.vm-function` is withheld by the release profile — but
the module policy switch (`config/vmfunctions-policy.json`,
`mcpExecutionEnabled`) remains the second gate if the aid is ever restored.

## Files

| File | Purpose |
|------|---------|
| `module@mcp.mjs` | `ß.mcpServer` (`create`, `resolvePrincipal`, default validateRequest with the `trustedLocal` verdict), the operator-terminal minter, the boot-step 4900 report and the session-origin registry on the module context |
| `include/toolServer.mjs` | `createMcpServer`, the server `ß.mcpServer.create` builds per session: `tools/list` and `tools/call` handlers, `invokeAidTool` (the MCP `$function` minting site) |
| `include/scope.mjs` | `hasScope`: the session's category ceiling, shared by tools, prompts and resources |
| `include/surfaces.mjs` | The `mcpInstructions`, `mcpPrompts` and `mcpResources` hooks: instruction composition with its default, and the `prompts/*` and `resources/*` handlers under the actor boundary |
| `@system-modules/mcp-principal/selftest@mcp/prompts-resources-oauth@dev.mjs` | Over the real route: instructions in `initialize`, prompt and resource list and get/read, and the refusals for a colleague who lacks the permission |
| `selftest@mcp/mcp-surface-contract.mjs` | The default instructions, a contribution reaching `initialize`, and no prompt or resource without a session |
| `include/localTokenFile.mjs` | The token file's format and writers: validated read, publication, `bindTokenFile` (one-time binding) and `rebindTokenFile` (the operator's compare-and-swap, `mcp-token.mjs rebind` only) |
| `selftest@worker/mcp-token-rebind.mjs` | `mcp-token.mjs rebind` offline on a scratch secrets directory: swap, mismatch, already-bound, missing or invalid file, token preserved, exit codes |
| `selftest@mcp/release-profile-mcp.mjs` | Surface 7: every withheld identity refused by exact name over the real route, the local allowlist pinned exactly, and no tools without a session (remote enablement is pinned by `mcp-remote`) |
| `hooks@mcp/route.mcp.mjs` | HTTP transport route (session map, per-session connect, heartbeat, reaper, DELETE) + the ONLY ambient-authority elevation site |
| `config/localAccess.mjs` | Localhost MCP category permissions |
| `config@mcp/localToken.mjs` | The local token definition (mcp thread only): fail-closed policy, absence reported as an error on a deployment and as a notice on an ephemeral instance |
| `selftest@worker/local-token-scope.mjs` | Pins that the token is not loaded outside the mcp thread, that its policy stays fail-closed, and that `absent` follows `ß.EPHEMERAL_INSTANCE` |
| `aid@mcp/ping.mjs` | Connectivity test tool |
| `aid@mcp/listTools.mjs` | List registered tools |
| `aid@mcp/serverInfo.mjs` | Server information tool |
| `include/operatorSupervision.mjs` | Operator-terminal supervision: the pure "is this the bound local principal" decision and the risk record the MCP boundary mints for it (owner decision 2026-09-30, always on) |
| `selftest@mcp/operator-supervision.mjs` | Pins that there is no supervision setting, the decision table and the record shape (the real-route round trip is `mcp-principal/selftest@mcp/operator-supervision-route.mjs`) |
| `include/remoteSupervision.mjs` | Remote OAuth supervision: the pure decisions — which session is remote, which verdicts pass, the `delegated` record, the refusal envelope |
| `include/supervision.mjs` | The two minting sites (operator-terminal, remote OAuth) built once at module init; the remote one writes the `attempted` row of a non-safe call |
| `include/callAudit.mjs` | `auditedCall`: the one terminal audit row of every `tools/call`; `auditTarget`, `callOutcome`, `LOCAL_CLIENT` |
| `include/rateLimit.mjs` | The sliding-window limiter of POST `/mcp` for OAuth sessions, the effective limits and the 429 message |
| `config/rateLimit.mjs` | `config/mcp-rate-limit.json`: `enabled`, `windowSeconds`, `perUser`, `perClient` |
| `selftest@mcp/call-audit.mjs`, `rate-limit.mjs`, `rate-limit-route.mjs` | The audit row of every outcome (pure), the limiter (pure), and 429 with `Retry-After` and one row per burst over the real route |
| `selftest@mcp/remote-supervision.mjs` | Pins the remote decision, policy, record and the audit-before-mutation order without a database (the real-route legs are `mcp-principal/selftest@mcp/remote-oauth-*@dev.mjs`) |

The real-route selftests (`release-profile-mcp` here; `transport-actor` and `operator-supervision-route` in `mcp-principal`)
need the instance's local token. Where `secrets/mcp-local-token.json` is not provisioned (a clean
instance) the parts that need no token still run and each test then returns
`ß.selftest.skip(…)` naming the missing file and `mcp-token.mjs provision`; a provisioned token
runs them in full.

## Dependencies

- `@modelcontextprotocol/sdk` - MCP TypeScript SDK
- `@database-modules/database` - a **hard** module dependency: `module@mcp.mjs` imposes
  its `run/recordToolAudit.mjs`, so the mcp thread does not boot without it. Remote OAuth
  writes are never made unrecorded. `createSupervision` still refuses a non-safe remote
  call when it is built without a writer; only `selftest@mcp/remote-supervision.mjs` builds it that way.

Tool discovery uses the aid runner's canonical `getInputSchema()`. The same runner validates `tools/call` parameters before invoking the factory; structured argument/schema errors become MCP error results. Invalid dynamic schemas are omitted from discovery. Authorization remains a separate mandatory gate.

DELETE `/mcp` uses the same authentication pre-handler as POST and GET. Local
trusted access policy is unchanged; session IDs are not authentication credentials.

## Local admission (audit 461)

Loopback is never a credential. Every `/mcp` request — POST, GET and DELETE,
with or without a session id — must arrive from loopback, unproxied, and carry
exactly one `Authorization: Bearer <token>` header whose value matches
`secrets/mcp-local-token.json` (`config@mcp/localToken.mjs`: `secret: true`,
`required: true`, `failure: "skip"`, no defaults — a missing or invalid file
disables admission rather than creating a blueprint; loaded and reported on the
mcp thread only, see "Missing token" below). Query-string tokens,
duplicate or malformed headers and tokens of another instance are refused, in
constant time, and refusals never echo the credential. The decision is the pure
function `include/localAuth.mjs`; `/mcp/health` is the only unauthenticated
route and returns `{"status":"ok"}`.

The token is an **application-administrator credential**, not a login token,
and it never selects SYSTEM: the credential file is bound (`user_id`) to a
dedicated service account — an operator-managed group `MCP local principal`
(hashtag `#mcp-local`) holding `database-administration` and `developer`
(`developer` since the per-user aid permission: principals provisioned earlier hold
only `database-administration` and reach `database.collection-definition` only after
an operator adds `developer` to that group), an account with the
reserved principal email and no login; both are ordinary documents so
administrators deactivate the account and edit the group's grants through the
users administration — and every admitted request runs in that account's identity
context with grants re-resolved per request (`ß.mcpServer.resolvePrincipal`)
and per tool call (`refreshAmbientActor`). Deleting or deactivating the
account, or removing the group's grant, takes effect on the next request of an
existing session. Cross-user socket targeting (`seeAll`) exists only with the
explicit `user-impersonation` grant on that account. An unbound token, a
missing/inactive account, or a deployment without the users/permissions
provider refuses admission; nothing falls back to SYSTEM or anonymous
execution. SYSTEM-only namespace restrictions stay closed to the principal —
adding grants cannot open them; only a separately reviewed, narrowly scoped
internal elevation could. The `config/localAccess.mjs` categories remain a
ceiling on the exposed tool surface, not grants.
Migration: `documentation/mcp-local-principal-migration.md` — `mcp-principal
status|create` (mcp thread; the command and its provisioning live in `@system-modules/mcp-principal`,
which needs the database, and reach this module's token file through `localTokenPath()` and
`bindTokenFile` on the mcp module context) creates group
and account once with minted ids under the config lease (`ß.CONFIG_LOCK`); the token file's
validated read, publication, binding and rebinding are `include/localTokenFile.mjs`, which the framework's
`@boilerplate/tooling/mcp-token.mjs` uses as well; each id and intended
content is journaled (fsynced) in `secrets/mcp-local-principal.journal.json`
BEFORE its save and confirmed after it (a matching pending record found on
resume is confirmed before the run advances), so an interrupted run resumes at
the first unverified step and a lost acknowledgement is recognised as the
command's own document; the journal is re-published durably on every run before any
mutation, and a publication that cannot be synced to disk (including a
filesystem that cannot sync directories) stops the run before the save it
guards. Recorded documents are verified on every inspected property
(group name, hashtag, exact grants; account email, active, membership,
hashtag); drift, a vanished confirmed document, or an unrelated document
carrying the name, hashtag or email refuses — nothing is adopted, recreated,
reactivated, repaired, rebound or re-granted. Live coverage:
`mcp-principal/selftest@mcp/mcp-principal-provisioning` (fixture identities, scratch secrets,
self-cleaning). Provision with
`node @boilerplate/tooling/mcp-token.mjs provision` (the installer does this as
the runtime user; a valid token is preserved, concurrent provisioners publish
exactly one token under the config loader's lease, and the file lives where the
loader reads it: `SECRETS_DIR` or `<project>/secrets`); rotate with `… rotate`, then
`cli.sh @worker restart mcp` — the restart closes every existing session and
SSE stream, and generated client configuration is refreshed by the mcp thread's
provisioning bootstep. The tool's modes are `provision`, `rotate`, `check`, `bind`
and `rebind <project-root> <from_user_id> <to_user_id>`, the operator's deliberate
compare-and-swap of an existing binding: offline, no database check (verify the
target with `mcp-principal status` first), token preserved, `rebound_from` and
`rebound` recorded, then an mcp-thread restart; see "Reversal and rotation" in the
migration document. Clients never embed the literal token: `.mcp.json`
carries `"headers": {"Authorization": "Bearer ${BOILERPLATE_MCP_TOKEN}"}`, the
headless `claude-code` runner passes the value through the child environment,
and interactive use goes through `bash @boilerplate/tooling/with-mcp-token.sh
claude` so nothing is printed.

Boundary: the file is owner-only, but every process running as the runtime
account — sibling instances included — can read it. The token blocks callers
without the credential and prevents accidental cross-instance access; isolation
against a compromised sibling on the same UID needs separate runtime identities.
Pinned by `selftest@mcp/local-token-auth.mjs`, `mcp-principal/selftest@mcp/transport-actor.mjs` and
`release-profile-mcp.mjs` (loopback bind + bare-loopback refusal).

## Operator-terminal supervision — the local principal reads AND writes

Owner decision 2026-09-30: the bound local principal is the operator's own agent
harness (Claude Code, Codex) started on the deployment host as the runtime user.
It queries and writes data through the framework machinery on every application,
instance and deployment — no setting, no in-chat confirmation. This supersedes,
for that principal only, the 2026-08-13 state in which the local transport was
read-only for direct callers.

How it works (`include/operatorSupervision.mjs`, `module@mcp.mjs`, `include/toolServer.mjs`):

- **Covers the bound local principal only.** The decision reads the loaded token
  binding and the admitted session's identity — never a session flag, a caller
  argument or a config key. An OAuth session is never covered: it gets the
  remote policy below.
- **Runs the assistant's own gate.** `invokeAidTool` calls the assistant
  module's published `resolveToolCall` with no grant (there is no personality):
  the one classifier classifies the call, the database module's STRICT resolvers
  compose the redacted before/after diff and read the generation, and the
  open-editor/draft consult runs. A pre-mint refusal (row gone, revisionless,
  seed-mirroring, readonly, open in an editor, diff over 16 KiB, unclassifiable
  format) is returned in the aids' own `{success:false, outcome, error}`
  envelope and no aid is constructed.
- **Mints from the verdict.** `$function.risk = {class, unclassified, mode:
  "operator-terminal", targetDigest, transport: "mcp", decision: "confirmed"}`
  (`"execute"` for a `safe` class) and `$function.expect = targetPrecondition(state)`,
  both assigned unconditionally. The aid's gates then run unchanged: write-target
  gate, permissions, `_rev`-qualified write, execution-side reservation.
- **Returns the change.** A successful write's response carries the diff the
  server composed as `change`, so the agent reports what was written. An aid that
  returns its own `change`, read back from the stored row, keeps it
  (`collection-definition` does): the server's diff is the confirmed proposal and
  cannot show what the save's mold defaulted or stripped.
- **Says so in `tools/list`.** Data-write tools gain the boundary's own sentence
  after the aid's generic block, which describes the in-chat form.
- **Logs each mint** as `mcp.risk <module>.<name> class=… supervision=operator-terminal
  decision=confirmed` (notice), a target refusal as `decision=target-refused`,
  an unclassified row in red. Version history attributes the write to the
  service account, so agent writes stay distinguishable from a human's.
- **Needs the classifier.** The gate lives in the `assistant` module. A
  deployment without it mints nothing, the aids keep refusing, and one notice
  says why.

Both write aids are covered — `collection-definition` reads the same record.
What stays closed is unchanged: the release profile (withheld aids never
register), the write-target gate (rawjson, foxaction code, protected
collections; definitions through the definition aid only), the SYSTEM-only
namespaces. An OAuth session has its own policy (next section).

## Remote OAuth supervision — the user's own agent writes under the user's grants

A remote OAuth client (`@system-modules/mcp-remote`) acts for one signed-in user.
Nobody on the server can confirm its calls, so the boundary decides from the
risk class alone (`include/remoteSupervision.mjs`, `include/supervision.mjs`).
It applies to a session that carries `oauth_client_id` and a `user_id`; the
operator decision requires no `oauth_client_id`, so the two never overlap.

For every call the boundary runs the assistant's `resolveToolCall` (strict target
resolution, open-editor consult, classification) inside the actor refresh, so the
user's grants are re-read from the account first. Then:

| Verdict | Result |
|---|---|
| target refused | refused before the aid is built (the target envelope) |
| `safe` | runs; record `decision: "execute"` |
| classified `structural` | runs under the user's grants; record `{mode: "oauth-mcp", decision: "delegated", oauthClientId}` |
| `destructive` | refused before the aid is built, audit `reason: "remote-refused"` |
| unclassified | refused before the aid is built, audit `reason: "remote-refused"` (fail closed) |

What this decides today (the explicit policy for destructive operations):

| Allowed (the user's own permissions still apply) | Refused remotely |
|---|---|
| `database-write` create, update of a versioned collection, duplicate, `archiveDocument`, `unarchiveDocument` | `deleteDocument` (archive instead), an update of an unversioned collection, `attachChatFile` (no conversation) |
| `document-draft` read, propose, apply (a draft, never a save) | `collection-definition` `setFieldFormula`, `removeDatafield`, `removeCollectionDefinition`, `setCollectionPermissions` |
| `collection-definition` structural rows, for `developer` holders only (the aid's `permission`) | zerotier `syncNetwork`, `deleteNetwork` |
| zerotier reads and `createNetwork`, `authorizeClient`, `assignUserToClient` | every other destructive or unclassified call (custom aids, seed writes, VM functions) |

The aids keep a second line: `database-write` accepts `delegated` only for create,
update, duplicate, archive and unarchive classified plain `structural`, and
`collection-definition` only for a structural row, so a boundary defect still
cannot remove data. The `autonomousBarred` cell is not read: it bars a
personality, and there is none here.

- **Audit.** A non-safe call writes an `attempted` row BEFORE the aid runs
  (`include/supervision.mjs`). A non-safe call whose `attempted` row is not
  stored — the append failed (logged with đ) — is refused
  (`audit-unavailable`): no remote change is made unrecorded. The terminal row
  of every call, remote or local, is described in "Audit of every tool call".
- **tools/list.** The aid's `remoteInstruction` replaces its generic block
  (`@ai-modules/assistant` include/instructionAssembly.mjs, same 1200-character
  cap), and data-write tools gain the remote sentence instead of the operator's.
- **Logs** `mcp.risk <module>.<name> class=… supervision=oauth-mcp user=… client=…
  decision=…` for every non-safe or data-write call and every refusal.
- **Without the classifier** (no `assistant` module) only the read-only tools run:
  the `basic`, `data-read`, `mcp` and `ui-read` categories and the read-only
  `system` tools (`REMOTE_FALLBACK_TOOLS`); every other call is refused.
- **A new aid** with non-safe operations needs a row in
  `@ai-modules/assistant/include/riskTable.mjs`, or it stays refused remotely.
  The table is a frozen code constant; an application aid has no extension point
  yet.

## Audit of every tool call

Every `tools/call` writes exactly one terminal `system.audit_log` row, local or OAuth, whatever the path:
success, refusal, error, unknown tool or a throw (`include/callAudit.mjs` `auditedCall`, wrapped around the whole
handler in `include/toolServer.mjs`, inside `refreshAmbientActor`). The writer is the database module's
`run/recordToolAudit.mjs`; it never throws, so a lost row never changes the answer.

| Field | Value |
|---|---|
| `timestamp` | the time of the row |
| `actor_id`, `actor_name`, … | the refreshed caller (database `include/auditLedger.mjs` `actorFields`); when the refresh failed closed (an account removed after admission), `actor_id` is the session's `user_id` |
| `oauth_client_id` | the OAuth client, or `"local"` for the bound local principal |
| `tool`, `tool_operation` | the full tool name and its `operation` argument |
| `risk_class` | the verdict class from the minter, null when none was minted |
| `database`, `collection`, `document_id` | the target ids from the arguments (a create's minted id from the answer) |
| `outcome`, `decision` | `ok`/`completed`, `refused`/`refused`, `error`/`failed` |
| `reason` | null on success; else `access-denied`, `remote-refused`, `audit-unavailable`, `unknown-tool`, `exception`, `error`, `rate-limited` or the aid's own refusal code |
| `supervision`, `transport` | `operator-terminal`, `oauth-mcp` or null; `mcp` |
| `duration_ms` | the handler's run time |

No argument value, aid answer, error message, token or header is stored (AC2). The admin page **MCP access**
(`@system-modules/mcp-remote`, "Admin page and kill switch") lists these rows. Selftests: `selftest@mcp/call-audit`
(pure: every outcome, local client, session-user fallback, no values), `mcp-principal/selftest@mcp/tool-call-audit@dev`
(the real route: success, access-denied, unknown tool, local, no sentinel in a stored row). The real-route selftests that
call tools remove the rows they wrote (by their unique client id, or by actor, tool and start time for local calls).

## Rate limit of remote sessions

`hooks@mcp/route.mcp.mjs` counts every POST `/mcp` of an OAuth session under its user and under its client, in an exact
sliding window (`include/rateLimit.mjs`, one limiter per mcp thread). The check runs right after the credential is
validated and before the principal is resolved. Over a limit the request is answered HTTP 429 with `Retry-After` (whole
seconds until enough of the window frees) and a JSON-RPC error. A refused request is not counted. A JSON-RPC batch counts
each of its messages, so an array body (which SDK versions with batch support accept) cannot carry many calls for one unit. The bound local principal is not limited: it is
the operator's own terminal on the host.

The limits come from the instance's `config/mcp-rate-limit.json` (`config/rateLimit.mjs`, written with the defaults on
first boot; a missing or invalid key uses its default):

| Key | Default | Meaning |
|---|---|---|
| `enabled` | `true` | `false` turns the limit off |
| `windowSeconds` | `60` | the window length |
| `perUser` | `120` | requests per user in the window, over all clients |
| `perClient` | `600` | requests per OAuth client in the window, over all users |

**Only the first refusal of a burst is recorded.** The first 429 of a key in a window writes one audit row (`outcome:
"refused"`, `reason: "rate-limited"`, the first `tools/call` of the body as `tool`, or null) and one notice. The later
refusals in the same window write nothing, by design: a runaway client is refused many times a second, and a row per
refusal would flood the ledger it must stay readable in. The counters live in memory, so a thread restart starts every
window empty. Selftests: `selftest@mcp/rate-limit` (pure, fake clock), `selftest@mcp/rate-limit-route` (the real route:
429, `Retry-After`, one row per burst).

Client setup on the host: `bash @boilerplate/tooling/agent-mcp-setup.sh` writes
the project `.mcp.json` (placeholder header, no literal token) and registers the
server with Codex; `bash @boilerplate/tooling/with-mcp-token.sh claude|codex`
launches either harness with the credential in its environment.

## Screen interaction

MCP has no screen-interaction tool: `interaction-aid.ui-interaction` is an in-app
admin assistant capability that refuses a call without the chat's own browser socket,
and its `ui` category is outside every MCP ceiling. `read-screen` (`ui-read`) remains
available to a principal whose ceiling includes it. `invokeAidTool` dispatches every
aid the same way.

`conversation-blocks.show-blocks` and `conversation-blocks.ask` (category `display`) are
not offered either: their result is a block display in the calling chat, which an MCP
client has no place to show, and `display` is outside every MCP ceiling. `ask` also
refuses a call without a chat handle (`OPERATION_UNAVAILABLE`).

## Session ownership and origins

The HTTP route binds each initialized session to a private immutable user/client
pair from the authenticated validator result. POST dispatch, GET event streams
and DELETE termination require the same pair. Local credentials and OAuth clients
are separate owners even for the same user; token refresh for the same OAuth
client/user may continue the session. Validators for OAuth must provide
`oauth_client_id`. Foreign lookups behave like unknown sessions and cannot refresh
activity or delete the owner's transport. Principal revalidation still runs on
every request. Idle expiry is checked on lookup, not only at the reaper tick.

Each tracked session also receives a distinct random internal origin handle.
Only owned dispatch stamps it as `mcpOrigin` in ambient context. It is never
accepted from tool arguments or returned as the wire session ID. The curated
`sessionOriginExists(origin)` capability checks the current non-system actor
against route-owned lifetime state; it does not prove credential validity, OAuth
consent, current scopes or tool permission; `revalidateSessionOrigin` below does.
Deletion revokes this evidence before awaiting transport close; the close callback
and idle reaper remove both indexes. Failed or closed initialization is not
registered and its per-session server is closed. Restart loses all origins.

The isolated `screen-mcp-session-owner` regression drives the real HTTP route
and SDK transport with authentication/Fastify doubles. It covers cross-user,
cross-client and local/OAuth session isolation on all three methods, owner
survival after foreign deletion, internal origin lifetime, principal revocation
and idle expiry. It starts no application or database.

`revalidateSessionOrigin(origin)` is a separate, asynchronous curated capability.
It requires a non-system owner, rechecks the private credential evidence, refreshes
the principal and rereads the credential ceiling after that refresh. It returns
only a frozen actor/category result or null, never user grants or execution
authority. Lifetime and ownership are checked after each await. A failed check
retires that origin; a later authenticated request can create a new one.

Validators return credential evidence outside `session`, so neither the SDK's
authInfo nor the model receives it. Local evidence retains a credential hash and
actor, then checks current loaded token binding, access enablement and categories.
The documented disk-token rotation still requires an MCP restart. OAuth evidence
is owned by mcp-remote and rereads the exact access-token hash, expiry, registration,
active account and scope. Token changes on an existing wire session rotate its
internal origin, so nothing bound to the old origin inherits a new token.
Missing evidence refuses revalidation without breaking ordinary session dispatch.

The HTTP harness now lives in `selftest@worker/include/`, which the selftest
loader does not register, and runs only in an isolated child process. Additional
pure regressions cover credential rotation/rebinding, revocation, category changes,
provider errors and session closure during principal refresh. Authentication and
database doubles are not real-route credential acceptance evidence.

Principal status recognizes the bound account's current groups after the migration
journal is removed. This is diagnostic ownership, not permission restoration or
rebinding. Provisioning regression covers the completed, journal-free status.
The local transport actor test observes ambient identity at the existing aid
factory and restores it in finally; business row contents are not actor evidence.
Raw HTTP admission tests keep the request socket open until the reply arrives.

The principal-provisioning selftest uses the shared verified fixture lifecycle.
It discovers internally minted IDs through its reserved fixture identities,
verifies removal and sweeps interrupted runs by the fixture email/hashtag patterns.
Cleanup errors cannot be suppressed or reported as success.

The principal provisioning regression captures and asserts the inactive-user refusal without changing production logging.

Operator-supervision route fixtures register both their original and updated names
with `ß.selftest.fixtures()`, presweep interrupted rows and verify cleanup after
the route exercise. Cleanup writes are checked.
