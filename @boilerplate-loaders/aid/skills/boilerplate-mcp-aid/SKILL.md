---
name: boilerplate-mcp-aid
description: Author AI/MCP tools (aid/ directory files) in Boilerplate v4 — exports and schema precedence, scope/category visibility, the select/execute confirmation pattern, thread targeting, bridging to browser sockets from the mcp thread. Use when asked to add an AI or MCP tool, or debug why a tool is missing, invisible, or failing.
---

# AI/MCP Tool (aid) Playbook

## Execution environment

Edit source and run offline checks in the authoring container. Do not start the
framework, applications, MongoDB, builder, tester or MCP here. In interactive
work, run live CLI, restarts, selftests and browser checks on your own instance
on the development Mac (`@boilerplate/platform/darwin/README.md`). Use devstage
only if the check needs Linux or that deployment, or if the user asks for it.
Use production only on the operator's instruction. In a Devpanel run, follow the
run contract. A local mount is not remote execution. If the Mac is unavailable,
report it; do not switch to devstage on your own;
do not repair local service registration or boot a local fallback.
See `@boilerplate/documentation/deployment-environments.md`.


Read first: `@boilerplate-loaders/aid/module.md` (the loader contract — its
Pitfalls section is mandatory reading) and `@system-modules/mcp-server/module.md`
(transport, auth, OAuth). Confirmation-pattern example: `@ai-modules/user-aid`.
This file is workflow; those docs win on conflict.

## Placement and naming

- `aid/<toolName>.mjs` registers `ß.aid.<module>.<toolName>` on every thread
  with the `servers` role (which includes `mcp`). Helpers go in
  `aid/include/` — other subdirectories are skipped.
- Thread targeting: the `@<thread>` filename suffix matches a thread NAME
  only — `tool@servers.mjs` matches nothing; use the `aid@servers/`
  directory for role targeting.
- Tool names must be unique across ALL modules for assistant consumption
  (flattened; duplicates and names >64 chars are skipped with an error).
  MCP addresses tools as `<module>.<toolName>` and is collision-free.

## Exports

- `default` async handler (required), `description` (a missing one logs a
  notice), `instruction` (extra assistant prompt text), `category`/`scope`.
- Schema: prefer `inputSchema` (JSON Schema) or the simple `parameters` map.
  Legacy `properties` without an explicit `required` export marks EVERY property
  required. All transports use the loader's canonical schema: `inputSchema` wins,
  then `parameters`, then `properties`. The runner validates before the factory
  and returns `invalid_arguments` without invoking it on invalid input.

## Visibility (why a tool "doesn't show up")

- Assistants check only `category` against the consumer's scope list; a
  consumer with no scope and no aids whitelist sees ALL tools. Fox and Duma
  default to `["basic", "data-read", "data-write", "custom"]`; Duma adds
  `display`.
- MCP intersects the tool's `scope` ∪ `category` with the session's
  permissions (`*` sees everything; local sessions use
  `mcp-local-access.json` defaults).
- A category no consumer lists makes the tool invisible to scoped consumers
  — silently.

## Handler protocol

- Called with the module context as `this` and ONE `$function` argument:
  `{ parameters, sid, … }` on the assistant path, `{ parameters, session }`
  on the MCP path (no browser `sid` there).
- Return `{ output }` to produce a result, or `{ select, execute }` for the
  chat-only confirmation pattern (AI offers, user confirms, `execute` runs).
- A throwing handler is caught and logged by the loader; the consumer sees a
  failed tool call — it never propagates. Return structured errors instead.

## The mcp thread has zero browser sockets

A tool that touches a browser tab (screenshots, UI state, interaction) must
bridge to the thread owning the socket: `ß.rpc.socketio.listSockets` →
resolve the target client → run capture/interaction on that thread. Pattern
implementations: `@ai-modules/interaction-aid`, `@system-modules/ui-snapshots`.

## Test loop

1. Restart the threads that load the tool (`bash @boilerplate/tooling/cli.sh @mcp restart`, plus
   a servers thread if assistants use it).
2. Check registration: the file appears as a `runtime/application-documentation/aid/` symlink; list via the
   MCP client (`mcp-server_listTools`) or ask the admin assistant to call it.
3. Failures land in the thread log (`đ` boxes) — `bash @boilerplate/tooling/verify.sh --no-restart`
   scans for red lines.
