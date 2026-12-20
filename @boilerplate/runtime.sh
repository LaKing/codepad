#!/bin/bash

## Source by this file's physical location; never evaluate a target project's code.
BP_RUNTIME_HELPER="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/tooling/runtime-paths.mjs"

## bp_runtime_paths <root> [current] — with "current", the same node start also
## resolves the current run into BP_CURRENT_RUN (empty when there is none).
bp_runtime_paths()
{
    local values command=paths
    local -a paths
    [[ "${2:-}" == "current" ]] && command=paths-current
    values=$("${NODE_BIN:-node}" "$BP_RUNTIME_HELPER" "$command" "${1:-$PWD}") || return 1
    mapfile -t paths <<< "$values"
    BP_PROJECT_ROOT=${paths[0]}
    RUNTIME_ROOT=${paths[1]}
    RUNTIME_INDEX=${paths[2]}
    RUNTIME_LOG=${paths[3]}
    RUNTIME_CERT=${paths[4]}
    RUNTIME_PROCESSES=${paths[5]}
    RUNTIME_TEMPORARY=${paths[6]}
    RUNTIME_DOCUMENTATION=${paths[7]}
    RUNTIME_REPORTS=${paths[8]}
    RUNTIME_VUE=${paths[9]}
    RUNTIME_MONGODB=${paths[10]}
    RUNTIME_FRAMEWORK_DOCUMENTATION=${paths[11]}
    BP_CURRENT_RUN=${paths[12]:-}
    export RUNTIME_FRAMEWORK_DOCUMENTATION
    export RUNTIME_MONGODB
    export BP_PROJECT_ROOT RUNTIME_ROOT RUNTIME_INDEX RUNTIME_LOG RUNTIME_CERT
    export RUNTIME_PROCESSES RUNTIME_TEMPORARY RUNTIME_DOCUMENTATION RUNTIME_REPORTS RUNTIME_VUE
}

bp_runtime_start()
{
    bp_runtime_paths "${1:-$PWD}" || return 1
    BP_RUN_LOG=$("${NODE_BIN:-node}" "$BP_RUNTIME_HELPER" start "$BP_PROJECT_ROOT") || return 1
    LOG="$BP_RUN_LOG/project.log"
    export BP_RUN_LOG LOG
}

bp_runtime_current()
{
    BP_RUN_LOG=$("${NODE_BIN:-node}" "$BP_RUNTIME_HELPER" current "$BP_PROJECT_ROOT") || return 1
    LOG="$BP_RUN_LOG/project.log"
    export BP_RUN_LOG LOG
}
