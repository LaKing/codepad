#!/bin/bash

## Explicit, repeatable adoption of known generated artifacts. Unknown data stays put.
set -euo pipefail
shopt -s nullglob
SCRIPT_DIRECTORY=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
source "$SCRIPT_DIRECTORY/../runtime.sh"
MODE=${1:---dry-run}
case "$MODE" in
    --dry-run|--apply) ;;
    *) echo "Usage: migrate-runtime.sh [--dry-run|--apply] [project-root]" >&2; exit 1 ;;
esac
bp_runtime_paths "${2:-$PWD}"

OLD=(var/tmp var/project.log index var/vue runtime/documentation var/documentation var/DOCUMENTATION.md var/doc-drift.md var/index-previous var/ui-snapshots var/database-export var/aid var/ai-model-catalog.json var/fox-branding)
NEW=(temporary/legacy-var-tmp log/legacy/project.log index vue application-documentation application-documentation application-documentation/DOCUMENTATION.md reports/doc-drift.md reports/index-previous reports/ui-snapshots reports/database-export application-documentation/aid temporary/ai-model-catalog.json temporary/fox-branding)

declare -A migration_targets=()
for i in "${!OLD[@]}"
do
    source_path="$BP_PROJECT_ROOT/${OLD[$i]}"
    target_path="$RUNTIME_ROOT/${NEW[$i]}"
    [[ -e "$source_path" || -L "$source_path" ]] || continue
    if [[ -n "${migration_targets[$target_path]:-}" ]]
    then
        echo "Migration conflict: multiple sources for $target_path; neither changed" >&2
        exit 1
    fi
    migration_targets[$target_path]=1
    if [[ -e "$target_path" || -L "$target_path" ]]
    then
        echo "Migration conflict: $source_path and $target_path both exist; neither changed" >&2
        exit 1
    fi
    echo "Move $source_path -> $target_path"
done

if [[ -e "$BP_PROJECT_ROOT/cert" || -L "$BP_PROJECT_ROOT/cert" ]]
then
    certificate_target=$(realpath -e "$BP_PROJECT_ROOT/cert")
    if [[ -e "$RUNTIME_CERT" || -L "$RUNTIME_CERT" ]]
    then
        [[ $(realpath -e "$RUNTIME_CERT") = "$certificate_target" ]] || { echo "Certificate destination conflict; identities preserved" >&2; exit 1; }
    else
        echo "Link $RUNTIME_CERT -> $certificate_target (preserve existing shared storage)"
    fi
fi

if [[ -e "$RUNTIME_FRAMEWORK_DOCUMENTATION" || -L "$RUNTIME_FRAMEWORK_DOCUMENTATION" ]]
then
    if [[ ! -L "$RUNTIME_FRAMEWORK_DOCUMENTATION" ]] || [[ $(realpath -e "$RUNTIME_FRAMEWORK_DOCUMENTATION") != $(realpath -e "$BP_PROJECT_ROOT/@boilerplate/documentation") ]]
    then
        echo "Framework documentation destination conflict; existing entry preserved" >&2
        exit 1
    fi
fi

if [[ -e "$BP_PROJECT_ROOT/project.log" || -L "$BP_PROJECT_ROOT/project.log" ]]
then
    [[ -L "$BP_PROJECT_ROOT/project.log" && $(readlink "$BP_PROJECT_ROOT/project.log") = runtime/log/current/project.log ]] || { echo "Project log destination conflict; existing entry preserved" >&2; exit 1; }
fi

if [[ "$MODE" = --apply ]]
then
    mkdir -p "$RUNTIME_PROCESSES"
    exec 8> "$RUNTIME_PROCESSES/application.lock"
    flock -n 8 || { echo "Stop this application before migration" >&2; exit 1; }
    for exe in "$BP_PROJECT_ROOT"/var/cli/* "$RUNTIME_PROCESSES"/cli/*
    do
        [[ -x "$exe" && ! -d "$exe" ]] || continue
        if timeout 3 "$exe" eval 'ß.THREAD' >/dev/null 2>&1
        then
            echo "Application is still answering at $exe; stop it before migration" >&2
            exit 1
        fi
    done
    for i in "${!OLD[@]}"
    do
        source_path="$BP_PROJECT_ROOT/${OLD[$i]}"
        target_path="$RUNTIME_ROOT/${NEW[$i]}"
        [[ -e "$source_path" || -L "$source_path" ]] || continue
        mkdir -p "$(dirname "$target_path")"
        mv -nT -- "$source_path" "$target_path"
        if [[ -e "$source_path" || -L "$source_path" ]]
        then
            echo "Migration destination appeared while moving $source_path; source retained" >&2
            exit 1
        fi
    done
    "${NODE_BIN:-node}" "$BP_RUNTIME_HELPER" project-log "$BP_PROJECT_ROOT"
    rmdir "$BP_PROJECT_ROOT/var" 2>/dev/null || true
    "${NODE_BIN:-node}" "$BP_RUNTIME_HELPER" framework-documentation "$BP_PROJECT_ROOT"
    if [[ -n "${certificate_target:-}" && ! -e "$RUNTIME_CERT" && ! -L "$RUNTIME_CERT" ]]
    then
        ln -s -- "$certificate_target" "$RUNTIME_CERT"
    fi
fi

echo "Remaining var entries are retained, including historical logs and recovery data:"
find "$BP_PROJECT_ROOT/var" -mindepth 1 -maxdepth 1 -printf '%f\n' 2>/dev/null || true
