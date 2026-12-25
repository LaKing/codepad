#!/bin/bash

# @boilerplate/tooling/cli.sh — intuitive entry point for the boilerplate CLI.
#
# Routes commands to a running thread's CLI socket executable
# (runtime/processes/cli/<starter>.<thread>, see @system-modules/cli/module.md).
# The worker thread is the default target — it always exists (the database
# layer requires it) and carries the administrative commands.
#
# Usage:
#   bash @boilerplate/tooling/cli.sh                        brief help
#   bash @boilerplate/tooling/cli.sh <command> [args...]    run a command on the worker
#   bash @boilerplate/tooling/cli.sh @<thread> <cmd> [...]  run on a specific thread
#   bash @boilerplate/tooling/cli.sh @<thread>              list that thread's commands
#
# Works without running threads too, with a limited offline command set:
#   help | status | threads | log [lines]
# These four names are always handled here — reach a thread command of the
# same name explicitly: cli.sh @worker status
#
# INSTANCE BINDING. This script serves exactly one application instance: the
# project tree it lives in (two directories up from this file, through the
# checkout's own `@boilerplate` link). Nothing here follows PWD, an editor's
# VAR/LOG, or another project's process directory. Three checks keep it that way:
#   - liveness is the launcher lease on runtime/processes/application.lock
#     (the starter holds it with flock while the instance runs); executables left
#     behind by a stopped instance are reported as STALE, never as RUNNING;
#   - only executables whose symlink target resolves inside THIS project root
#     count — a copied or foreign cli/ directory is ignored;
#   - more than one starter prefix among the live executables is refused unless
#     the STARTER environment variable names the one to use.
#
# Tip: alias cli='bash <project-root>/@boilerplate/tooling/cli.sh'

if [[ $(uname -s) == Darwin ]]
then
    source "$(cd -P "$(dirname "${BASH_SOURCE[0]}")" && pwd)/../platform/tooling.sh" || exit 1
fi

set -euo pipefail
shopt -s nullglob

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
# Resolve process paths from this project; inherited editor paths cannot redirect the CLI.
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/../runtime.sh"
bp_runtime_paths "$ROOT" current
RUN_LOG=$BP_CURRENT_RUN
CLI_DIR="$RUNTIME_PROCESSES/cli"

# The instance is RUNNING while the launcher holds the lease (starter.sh:
# `exec 8> application.lock; flock -n 8`). A free lock with executables still
# on disk is a stopped instance whose symlinks were not cleaned — STALE, not
# running. Both answers are about THIS project's lock file only.
instance_running()
{
    local lock="$RUNTIME_PROCESSES/application.lock"
    [ -e "$lock" ] || return 1
    command -v flock > /dev/null 2>&1 || return 1
    (
        exec 8< "$lock" || exit 1
        flock -n 8 && exit 1
        exit 0
    )
}

# An executable belongs to this instance when it is a symlink whose target
# resolves inside this project root (the cli module links
# runtime/processes/cli/<starter>.<thread> -> <root>/@system-modules/cli/cli.mjs).
# Anything else in the directory — a foreign copy, a stray file — is ignored.
# The link target is compared as WRITTEN first (the cli module writes
# <root>/@system-modules/cli/cli.mjs through the checkout's own collection link,
# which resolves into the framework checkout on a symlinked deployment), then
# fully resolved for copied deployments where root and target are physical.
owned_executable()
{
    local f="$1" written resolved root
    [ -L "$f" ] || return 1
    [ -x "$f" ] || return 1
    written=$(readlink -- "$f" 2>/dev/null) || return 1
    case "$written" in
        "$ROOT"/*) return 0 ;;
    esac
    resolved=$(readlink -f -- "$f" 2>/dev/null) || return 1
    root=$(readlink -f -- "$ROOT" 2>/dev/null) || return 1
    case "$resolved" in
        "$root"/*) return 0 ;;
    esac
    return 1
}

starter_prefixes()
{
    # Unique starter prefixes among this instance's executables. Sockets
    # (ipc-<thread>.socket) live in the same directory — skip them.
    local names=()
    local f base prefix previous=
    for f in "$CLI_DIR"/*.*;
    do
        base=${f##*/}
        case "$base" in
            ipc-*) continue ;;
        esac
        # Discovery needs one owned link per starter. The requested thread is
        # checked separately at dispatch, and listings check every link.
        prefix=${base%%.*}
        if [ -n "$previous" ] && [ "$prefix" = "$previous" ];
        then
            continue
        fi
        owned_executable "$f" || continue
        names+=("$prefix")
        previous=$prefix
    done
    [ "${#names[@]}" -eq 0 ] && return 1
    printf '%s\n' "${names[@]}" | sort -u
}

# Exactly one starter, or the one STARTER names. Prints the starter on success.
# Failure reasons go to stderr and are distinct: not running, stale executables,
# no executables, ambiguous prefixes.
find_starter()
{
    local prefixes count
    prefixes=$(starter_prefixes || true)
    count=$(printf '%s' "$prefixes" | grep -c . || true)
    if ! instance_running;
    then
        if [ "$count" -gt 0 ];
        then
            echo "cli.sh: the instance in $ROOT is NOT RUNNING — $count starter executable set(s) in $CLI_DIR are STALE (lease free)" >&2
        else
            echo "cli.sh: the instance in $ROOT is NOT RUNNING — no CLI executables in $CLI_DIR" >&2
        fi
        return 1
    fi
    if [ -n "${STARTER:-}" ];
    then
        if printf '%s\n' "$prefixes" | grep -qx -- "$STARTER";
        then
            echo "$STARTER"
            return 0
        fi
        echo "cli.sh: STARTER=$STARTER has no executables in $CLI_DIR (found: $(printf '%s' "$prefixes" | tr '\n' ' '))" >&2
        return 1
    fi
    case "$count" in
        0)
            echo "cli.sh: the lease in $ROOT is held but no executables owned by this project exist in $CLI_DIR yet (still booting, or a foreign cli/ directory)" >&2
            return 1
            ;;
        1)
            echo "$prefixes"
            return 0
            ;;
        *)
            echo "cli.sh: $count starter prefixes in $CLI_DIR ($(printf '%s' "$prefixes" | tr '\n' ' ')) — set STARTER=<name> to choose" >&2
            return 1
            ;;
    esac
}

live_threads()
{
    local starter="$1"
    local f base
    for f in "$CLI_DIR/$starter".*;
    do
        owned_executable "$f" || continue
        base=${f##*/}
        printf '%s\n' "${base#*.}"
    done
}

show_help()
{
    cat << 'EOF'
Boilerplate CLI — route commands to a running thread (default: worker)

Usage:
  cli.sh <command> [args...]       run a CLI command on the worker thread
  cli.sh @<thread> <cmd> [args]    run on a specific thread
  cli.sh @<thread>                 list that thread's commands

Common live commands:
  eval '<expression>'              run JavaScript in the thread (ß namespace)
  exec <file.js>                   run a JS file in the thread
  restart [thread]                 cleanly respawn a thread
  selftest                         run the thread's selftest suite
  elevate <email>                  add a user to the admins group
  password <email>                 generate a new password for a user

Offline commands (work without a running application):
  help                             this help
  status                           is the application running, which threads
  threads                          configured threads of the last boot
  log [lines]                      tail runtime/log/current/project.log (default 50)
EOF

    local starter
    echo ""
    echo "Bound to the instance in: $ROOT"
    if starter=$(find_starter 2> /dev/null);
    then
        echo "Application is RUNNING (starter: $starter). Full command list of the worker:"
        echo ""
        "$CLI_DIR/$starter.worker" 2>/dev/null || true
    else
        find_starter 2>&1 > /dev/null | sed 's/^cli.sh: //' || true
        echo "Only the offline commands above are available. Start it with: bash $ROOT/restart.sh"
    fi
}

show_status()
{
    local starter reason
    echo "project root:  $ROOT"
    echo "process directory: $RUNTIME_PROCESSES"
    if starter=$(find_starter 2> /dev/null);
    then
        echo "status:        RUNNING (starter: $starter, lease held)"
        echo "threads with a live CLI socket:"
        live_threads "$starter" | sed 's/^/  - /'
    else
        reason=$(find_starter 2>&1 > /dev/null | sed 's/^cli.sh: //' || true)
        if instance_running;
        then
            echo "status:        RUNNING but unresolved — $reason"
        else
            echo "status:        NOT RUNNING — ${reason#the instance in $ROOT is NOT RUNNING — }"
        fi
    fi
    # This command stays OFFLINE (see the header): it reports what is on disk.
    # Whether the threads actually answer is a different question.
    echo "readiness:     bash @boilerplate/tooling/ready.sh"
    # Module last-run status lines (one line per runtime/reports/<name>.status file, e.g. database-backup).
    local status_file
    for status_file in "$RUNTIME_REPORTS"/*.status;
    do
        [ -f "$status_file" ] || continue
        echo "$(basename "$status_file" .status): $(head -n 1 "$status_file" | cut -c1-512)"
    done
}

show_threads()
{
    if [ -f "$RUNTIME_PROCESSES/threads.list" ];
    then
        echo "thread	lifecycle	dependencies	port (as of last boot)"
        cat "$RUNTIME_PROCESSES/threads.list"
    else
        echo "No $RUNTIME_PROCESSES/threads.list — the application has not booted yet."
        exit 1
    fi
}

show_log()
{
    local lines="${1:-50}"
    if [ -n "$RUN_LOG" ] && [ -f "$RUN_LOG/project.log" ];
    then
        tail -n "$lines" "$RUN_LOG/project.log"
    else
        echo "No $RUN_LOG/project.log — the application has not booted yet."
        exit 1
    fi
}

# ---------------------------------------------------------------------------

if [ "$#" -eq 0 ];
then
    show_help
    exit 0
fi

# Offline commands — always handled here (use `cli.sh @<thread> <name>` to
# reach a thread command with one of these names).
case "$1" in
    help|-h|--help)
        show_help
        exit 0
        ;;
    status)
        show_status
        exit 0
        ;;
    threads)
        show_threads "${@:2}"
        exit 0
        ;;
    log)
        show_log "${2:-50}"
        exit 0
        ;;
esac

# Live commands — route to a thread executable.
THREAD=worker
if [[ "$1" == @* ]];
then
    THREAD="${1#@}"
    shift
fi

if ! STARTER=$(find_starter);
then
    echo "Offline commands: help, status, threads, log. Start the application with: bash $ROOT/restart.sh" >&2
    exit 1
fi

EXE="$CLI_DIR/$STARTER.$THREAD"
if ! owned_executable "$EXE";
then
    echo "Thread '$THREAD' has no CLI executable. Threads with a live CLI:"
    live_threads "$STARTER" | sed 's/^/  - /'
    exit 1
fi

# exec preserves stdin (eval -/exec - piping) and the exit code contract.
exec "$EXE" "$@"
