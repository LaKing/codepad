#!/bin/bash
## Module-owned dependency lifecycle entry point (see tooling/dependencies.mjs).
## Runs from the project root with the project's PINNED Node major, resolved
## explicitly (never the account's nvm default): NODE_BIN, else `nvm which <major>`,
## else a `node` on PATH of that major.
set -euo pipefail
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
cd "$ROOT"
PIN=$(tr -d '[:space:]' < "$ROOT/@boilerplate/node-version")
NODE="${NODE_BIN:-}"
if [ -z "$NODE" ] && [ -s "$HOME/.nvm/nvm.sh" ]
then
    # shellcheck disable=SC1091
    NODE=$(. "$HOME/.nvm/nvm.sh" > /dev/null 2>&1; nvm which "$PIN" 2>/dev/null || true)
fi
if [ -z "$NODE" ]
then
    NODE=$(command -v node || true)
fi
if [ -z "$NODE" ] || [ ! -x "$NODE" ]
then
    echo "dependencies: no Node $PIN executable (set NODE_BIN or install it with @installation-modules/nodejs/nvm-install.sh)" >&2
    exit 1
fi
MAJOR=$("$NODE" -p 'process.versions.node.split(".")[0]')
if [ "$MAJOR" != "$PIN" ]
then
    echo "dependencies: $NODE is Node $MAJOR, the project pins $PIN (set NODE_BIN to a Node $PIN executable)" >&2
    exit 1
fi
export NODE_BIN="$NODE"
if [[ $(uname -s) == Darwin ]]; then
    source "$ROOT/@boilerplate/platform/host.sh"
    bp_host_prepare
fi
exec "$NODE" "$ROOT/@boilerplate/tooling/dependencies.mjs" "$@"
