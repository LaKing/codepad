#!/bin/bash

## Shared resolver; source from the framework's physical location.
BP_DATASTORE_HELPER="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/tooling/datastore-paths.mjs"

bp_datastore_paths()
{
    local values
    local -a paths
    values=$("${NODE_BIN:-node}" "$BP_DATASTORE_HELPER" paths "${1:-$PWD}") || return 1
    mapfile -t paths <<< "$values"
    DATASTORE_ROOT=${paths[1]}
    DATASTORE_MAILDIR=${paths[2]}
    DATASTORE_DATABASE=${paths[3]}
    DATASTORE_MONGODB_DATA=${paths[4]}
    DATASTORE_DOCUMENT_FILES=${paths[5]}
    DATASTORE_MONGODB=${paths[6]}
    export DATASTORE_MONGODB
    export DATASTORE_ROOT DATASTORE_MAILDIR DATASTORE_DATABASE DATASTORE_MONGODB_DATA DATASTORE_DOCUMENT_FILES
}

bp_datastore_check()
{
    "${NODE_BIN:-node}" "$BP_DATASTORE_HELPER" check "${1:-$PWD}"
}

## Lexical datastoreLayout(root).mongodbData, the same answer as Node's
## path.resolve(root) + datastore/mongodb/data, computed in-shell. Decision: the
## MongoDB ownership gate and the data proof call this on every start and about a
## hundred times per ownership-gate selftest, and a Node process per call was
## most of that test's time. core/datastore-paths.mjs stays the canonical layout;
## the selftest tester@dev/datastore-shell-layout pins this copy to it. A relative
## root resolves against the physical cwd (pwd -P), as Node's process.cwd() does.
## Pitfall: command substitution strips EVERY trailing newline, and a directory
## name may end in one; the sentinel keeps them, then only pwd's own is removed.
## Reads no environment, so the gate stays environment-free.
bp_datastore_mongodb_data()
{
    local rest="${1-}" part resolved="" cwd
    local -a kept=()
    if [[ "$rest" != /* ]]
    then
        cwd="$(pwd -P && printf x)"
        cwd=${cwd%x}
        rest="${cwd%$'\n'}/$rest"
    fi
    while [[ -n "$rest" ]]
    do
        part=${rest%%/*}
        if [[ "$part" == "$rest" ]]
        then
            rest=""
        else
            rest=${rest#*/}
        fi
        case "$part" in
            "" | .) ;;
            ..) if ((${#kept[@]} > 0)); then kept=("${kept[@]:0:${#kept[@]}-1}"); fi ;;
            *) kept+=("$part") ;;
        esac
    done
    for part in ${kept[@]+"${kept[@]}"}
    do
        resolved+="/$part"
    done
    printf '%s/datastore/mongodb/data\n' "$resolved"
}
