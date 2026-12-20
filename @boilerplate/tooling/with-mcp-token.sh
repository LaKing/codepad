#!/bin/bash
## Run a command with BOILERPLATE_MCP_TOKEN set from this project's secrets
## (the framework's ß.SECRETS contract: SECRETS_DIR or <project>/secrets), so a
## `.mcp.json` header of `Bearer ${BOILERPLATE_MCP_TOKEN}` resolves without the
## credential ever being printed. Codex reads the same variable when registered
## with `--bearer-token-env-var BOILERPLATE_MCP_TOKEN` (agent-mcp-setup.sh does
## that). Usage (from the project root):
##     bash @boilerplate/tooling/with-mcp-token.sh claude [args...]
##     bash @boilerplate/tooling/with-mcp-token.sh codex [args...]
set -euo pipefail
if [ "$#" -eq 0 ]
then
    echo "Usage: with-mcp-token.sh <command> [args...]" >&2
    exit 64
fi
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
# Resolve the file and read the token through the same module the tool uses.
TOKEN=$(cd "$ROOT" && node --input-type=module -e '
import { tokenFile } from "./@boilerplate/tooling/mcp-token.mjs";
import fs from "node:fs";
const file = tokenFile(process.cwd());
let value;
try { value = JSON.parse(fs.readFileSync(file, "utf8")); } catch { console.error("with-mcp-token: " + file + " is not provisioned — run: node @boilerplate/tooling/mcp-token.mjs provision"); process.exit(1); }
if (!/^[a-f0-9]{64}$/.test(value?.token)) { console.error("with-mcp-token: invalid token file " + file); process.exit(1); }
process.stdout.write(value.token);
') || exit 1
BOILERPLATE_MCP_TOKEN="$TOKEN" exec "$@"
