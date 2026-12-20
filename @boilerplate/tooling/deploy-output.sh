#!/bin/bash
# Shared output, logging and heartbeat helpers for deployment scripts.
# Sourced by release.sh, quick-deploy.sh, normal-release.sh and deploy-release.sh.
#
# Environment contract:
#   BP_DEPLOY_VERBOSE=1   print full diagnostic output to stdout as well as the log file
#   BP_DEPLOY_LOG=<path>  shared log file for the entire run (inherited by inner scripts)
#   BP_DEPLOY_HEARTBEAT   seconds between progress lines for quiet subcommands (default 30)

bp_deploy_is_verbose()
{
    [[ ${BP_DEPLOY_VERBOSE:-0} == 1 ]]
}

# Opens the shared log file once per run if no outer script already opened one.
# Call only after read-only planning finishes so --plan and pre-plan checks write nothing.
bp_deploy_log_init()
{
    local source_dir=$1 label=$2 kind=$3
    if [[ -n ${BP_DEPLOY_LOG:-} ]]
    then
        return 0
    fi
    mkdir -p "$source_dir/runtime/log"
    BP_DEPLOY_LOG="$source_dir/runtime/log/$label-$kind-$(date +%Y%m%d-%H%M%S)-$$.log"
    : > "$BP_DEPLOY_LOG"
    export BP_DEPLOY_LOG
    BP_DEPLOY_LOG_OWNER=1
}

bp_deploy_log_append()
{
    if [[ -n ${BP_DEPLOY_LOG:-} && ${BP_DEPLOY_LOG_TEE:-0} != 1 ]]
    then
        printf '%s\n' "$*" >> "$BP_DEPLOY_LOG"
    fi
}

bp_deploy_say()
{
    printf '%s\n' "$*"
    bp_deploy_log_append "$*"
}

bp_deploy_stamp()
{
    local line="[$(date +%T)] $*"
    printf '%s\n' "$line"
    bp_deploy_log_append "$line"
}

bp_deploy_warn()
{
    printf '%s\n' "$*" >&2
    bp_deploy_log_append "$*"
}

bp_deploy_detail()
{
    if bp_deploy_is_verbose
    then
        printf '%s\n' "$*"
    fi
    bp_deploy_log_append "$*"
}

# Formats a duration in seconds as "12s" or "3m43s".
bp_deploy_duration()
{
    local secs=$1
    if (( secs >= 60 ))
    then
        printf '%dm%02ds' $((secs / 60)) $((secs % 60))
    else
        printf '%ds' "$secs"
    fi
}

# Runs a command and copies its stderr to BP_DEPLOY_LOG. Its stdout, stderr and exit status reach the caller unchanged.
# The copy is complete when this returns, which a `2> >(tee)` redirection does not guarantee.
# A shell function, so it goes before `timeout`, never behind it.
bp_deploy_log_errors()
{
    local rc=0
    if [[ -z ${BP_DEPLOY_LOG:-} || ${BP_DEPLOY_LOG_TEE:-0} == 1 ]]
    then
        "$@" || rc=$?
        return "$rc"
    fi
    { "$@" 2>&1 >&3 3>&- | tee -a "$BP_DEPLOY_LOG" >&2 3>&- || rc=${PIPESTATUS[0]}; } 3>&1
    return "$rc"
}

# Runs a noisy command while keeping the terminal concise.
# In verbose mode streams to stdout (and appends to BP_DEPLOY_LOG if set).
# In normal mode captures output into BP_DEPLOY_LOG, prints a heartbeat every
# BP_DEPLOY_HEARTBEAT seconds, and on failure prints the last 20 lines of the
# command's output plus the log path.
bp_deploy_run_logged()
{
    local label=$1
    shift
    local start=$SECONDS rc=0 interval=${BP_DEPLOY_HEARTBEAT:-30}
    [[ $interval =~ ^[1-9][0-9]*$ ]] || interval=30

    if bp_deploy_is_verbose
    then
        if [[ -n ${BP_DEPLOY_LOG:-} && ${BP_DEPLOY_LOG_TEE:-0} != 1 ]]
        then
            "$@" 2>&1 | tee -a "$BP_DEPLOY_LOG" || rc=${PIPESTATUS[0]}
        else
            "$@" || rc=$?
        fi
        return "$rc"
    fi

    local target=${BP_DEPLOY_LOG:-} tmp='' before=0
    if [[ -z $target ]]
    then
        tmp=$(mktemp)
        target=$tmp
    elif [[ -f $target ]]
    then
        before=$(wc -l < "$target")
    fi

    bp_deploy_stamp "$label..."
    (
        spid=''
        trap '[[ -z $spid ]] || kill "$spid" 2> /dev/null; exit 0' TERM INT
        elapsed=0
        while :
        do
            sleep "$interval" &
            spid=$!
            wait "$spid" 2> /dev/null || exit 0
            elapsed=$((elapsed + interval))
            printf '[%s] %s still running (%s)...\n' "$(date +%T)" "$label" "$(bp_deploy_duration "$elapsed")"
        done
    ) &
    local hb_pid=$!

    "$@" >> "$target" 2>&1 || rc=$?
    kill "$hb_pid" 2> /dev/null || true
    wait "$hb_pid" 2> /dev/null || true

    local took=$((SECONDS - start))
    if (( rc != 0 ))
    then
        bp_deploy_warn "[$label] failed after $(bp_deploy_duration "$took") (exit $rc)"
        if [[ -f $target ]]
        then
            local snippet
            snippet=$(tail -n "+$((before + 1))" "$target" | tail -n 20)
            if [[ -n $snippet ]]
            then
                printf '%s\n' "$snippet" | sed 's/^/  /' >&2
            fi
        fi
        if [[ -n ${BP_DEPLOY_LOG:-} ]]
        then
            printf '  inspect full log: %s\n' "$BP_DEPLOY_LOG" >&2
        fi
    fi
    [[ -z $tmp ]] || rm -f -- "$tmp"
    return "$rc"
}
