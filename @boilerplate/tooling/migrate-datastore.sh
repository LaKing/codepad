#!/bin/bash

## Explicit adoption of durable stores; default is a read-only plan.
set -euo pipefail
SCRIPT_DIRECTORY=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
MODE=${1:---dry-run}
PROJECT_ROOT=${2:-$PWD}
case "$MODE" in
    --dry-run|--apply) ;;
    *) echo "Usage: migrate-datastore.sh [--dry-run|--apply] [project-root]" >&2; exit 1 ;;
esac
source "$SCRIPT_DIRECTORY/../runtime.sh"
bp_runtime_paths "$PROJECT_ROOT"
if [[ "$MODE" = --apply ]]
then
    mkdir -p "$RUNTIME_PROCESSES"
    exec 8> "$RUNTIME_PROCESSES/application.lock"
    flock -n 8 || { echo "Stop this application before datastore migration" >&2; exit 1; }
fi
"${NODE_BIN:-node}" "$SCRIPT_DIRECTORY/migrate-datastore.mjs" "$MODE" "$BP_PROJECT_ROOT"
