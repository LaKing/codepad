#!/bin/bash
# CODEPAD icon: mdi-restart
# CODEPAD hint: Restart the registered application service without committing or publishing
# CODEPAD popup: false

## No root shell, environment sourcing, ownership repair or transient unit creation.
set -euo pipefail
SCRIPT_DIRECTORY=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
PROJECT_DIRECTORY=$(pwd -P)
/usr/bin/node "$SCRIPT_DIRECTORY/tooling/service-control.mjs" "$PROJECT_DIRECTORY" restart
printf 'Restarted registered service for %s\n' "$PROJECT_DIRECTORY"
