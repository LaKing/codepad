#!/bin/bash
## Configure the agent harnesses on THIS deployment host for the local MCP
## transport. Writes <project>/.mcp.json for Claude Code and registers the same
## server with Codex. The token is never embedded: the Claude header resolves
## ${BOILERPLATE_MCP_TOKEN} and Codex reads the same variable, both exported by
## with-mcp-token.sh at launch.
##
## Usage (from the project root, as the runtime user):
##     bash @boilerplate/tooling/agent-mcp-setup.sh            # Claude Code + Codex
##     bash @boilerplate/tooling/agent-mcp-setup.sh --claude   # .mcp.json only
##     bash @boilerplate/tooling/agent-mcp-setup.sh --codex    # Codex registration only
## Then start a harness with the credential in its environment:
##     bash @boilerplate/tooling/with-mcp-token.sh claude
##     bash @boilerplate/tooling/with-mcp-token.sh codex
##
## Reads and writes both work out of the box for the bound local principal —
## there is no setting (see @system-modules/mcp-server/module.md § Operator-
## terminal supervision).
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
DO_CLAUDE=1
DO_CODEX=1
case "${1:-}" in
    "")
        ;;
    --claude)
        DO_CODEX=0
        ;;
    --codex)
        DO_CLAUDE=0
        ;;
    *)
        echo "Usage: agent-mcp-setup.sh [--claude|--codex]" >&2
        exit 64
        ;;
esac

# The mcp thread's port is FIXED per instance: 7900 unless the instance's .env
# moves it with PORT_MCP (@boilerplate/core/instance.mjs).
PORT=7900
if [ -f "$ROOT/.env" ]
then
    ENV_PORT=$(grep -E '^PORT_MCP=' "$ROOT/.env" | tail -n 1 | cut -d= -f2- | tr -d '[:space:]"' || true)
    if [ -n "${ENV_PORT:-}" ]
    then
        PORT="$ENV_PORT"
    fi
fi
URL="http://127.0.0.1:${PORT}/mcp"
NAME=$(basename "$ROOT" | tr -c 'A-Za-z0-9_-\n' '-')

if [ "$DO_CLAUDE" -eq 1 ]
then
    # Merge into an existing .mcp.json rather than replacing it: other servers
    # (an editor's, a sibling instance's) stay as they are.
    node --input-type=module -e '
import fs from "node:fs";
const [file, name, url] = process.argv.slice(1);
let config = {};
try { config = JSON.parse(fs.readFileSync(file, "utf8")); } catch { config = {}; }
if (Object.prototype.toString.call(config) !== "[object Object]") config = {};
if (Object.prototype.toString.call(config.mcpServers) !== "[object Object]") config.mcpServers = {};
config.mcpServers[name] = { type: "http", url, headers: { Authorization: "Bearer ${BOILERPLATE_MCP_TOKEN}" } };
fs.writeFileSync(file, JSON.stringify(config, null, 4) + "\n");
console.log("Claude Code: " + file + " → " + name + " at " + url);
' "$ROOT/.mcp.json" "$NAME" "$URL"
fi

if [ "$DO_CODEX" -eq 1 ]
then
    if ! command -v codex >/dev/null 2>&1
    then
        echo "Codex: the codex CLI is not on PATH — skipped (register later with: codex mcp add $NAME --url $URL --bearer-token-env-var BOILERPLATE_MCP_TOKEN)" >&2
    else
        # `codex mcp add` refuses a name that already exists; replace it so a
        # moved port or renamed root lands.
        codex mcp remove "$NAME" >/dev/null 2>&1 || true
        codex mcp add "$NAME" --url "$URL" --bearer-token-env-var BOILERPLATE_MCP_TOKEN
        echo "Codex: registered $NAME at $URL (token from BOILERPLATE_MCP_TOKEN)"
    fi
fi

if ! node "$ROOT/@boilerplate/tooling/mcp-token.mjs" check "$ROOT" >/dev/null 2>&1
then
    echo "Note: the local MCP token is not provisioned or not bound on this instance — see @boilerplate/documentation/mcp-local-principal-migration.md" >&2
fi
