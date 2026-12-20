# @DOC The launcher's exit status (starter.sh): masters waited for in exit order, and a no-restart code (core/exit-codes.sh) from any master kept through a failed cleanup, so the unit's RestartPreventExitStatus= holds.
# Sourced by starter.sh after core/shutdown-timing.sh, core/shutdown-runtime.sh (bp_shutdown_processes)
# and core/exit-codes.sh. Offline matrix: bash @boilerplate/tooling/test-launcher-exit.sh; live pin:
# @system-modules/tester@dev/selftest@worker/shutdown-runtime.mjs.
# shellcheck shell=bash

# bp_no_restart <status> — the status is a deliberate "do not restart" stop.
bp_no_restart()
{
    [[ " ${BP_NO_RESTART_EXIT_CODES:-} " == *" $1 "* ]]
}

# bp_wait_masters "<master pids>" — waits for the masters in EXIT order, not
# launch order, so a fail-stop is seen whichever master raises it. The first
# no-restart status returns at once, leaving the other masters for
# bp_launcher_finish to stop gracefully; otherwise it returns, once every master
# has exited, the status of the last master in launch order (the launcher's
# rule before this function existed). `wait -n -p` needs bash >= 5.1.
bp_wait_masters()
{
    local remaining=" $1 " pid status last=0 next
    local -A seen=()
    while [[ -n ${remaining// /} ]]
    do
        pid=""
        # shellcheck disable=SC2086 # the pid list is word-split on purpose
        wait -n -p pid $remaining
        status=$?
        # A trapped signal interrupts wait without a pid: the trap decides the exit.
        [[ -n $pid ]] || return "$status"
        seen[$pid]=$status
        remaining=${remaining/ $pid / }
        if bp_no_restart "$status"
        then
            return "$status"
        fi
    done
    for next in $1
    do
        last=${seen[$next]:-0}
    done
    return "$last"
}

# bp_launcher_status <master status> <processes failed 0|1> <mongodb failed 0|1>
# — sets BP_LAUNCHER_STATUS. A no-restart status survives a failed cleanup: exit
# 1 instead would let Restart=always start an application that only meets its
# boot gate again. Every other status keeps the launcher's earlier rule.
bp_launcher_status()
{
    local master=$1 processes=$2 mongodb=$3
    # shellcheck disable=SC2034 # read by the caller (starter.sh's EXIT trap)
    BP_LAUNCHER_STATUS=$master
    if bp_no_restart "$master"
    then
        if (( processes != 0 || mongodb != 0 ))
        then
            echo "# exiting $master (no-restart) despite cleanup failure" >&2
        fi
        return 0
    fi
    if (( processes != 0 || mongodb != 0 ))
    then
        # shellcheck disable=SC2034 # read by the caller
        BP_LAUNCHER_STATUS=1
    fi
    return 0
}

# bp_launcher_finish <master status> "<master pids>" <registry> <mongodb enabled>
# — the launcher's EXIT path: every owned Node process confirmed gone (survivors
# get one TERM and run their ordinary graceful shutdown), only then MongoDB.
# Sets BP_LAUNCHER_STATUS. Runs in the launcher's own shell, never in $(...):
# reaping and mongodb_stop need its children. mongodb_stop is the caller's.
bp_launcher_finish()
{
    local master=$1 pids=$2 registry=$3 mongodb_enabled=$4 processes=0 mongodb=0
    if ! bp_shutdown_processes "$pids" "$registry"
    then
        # Termination unconfirmed: an owned process may still be writing.
        echo "# leaving MongoDB running: Node termination unconfirmed" >&2
        processes=1
    elif [[ -n $mongodb_enabled ]] && ! mongodb_stop
    then
        echo "# mongodb_stop failed" >&2
        mongodb=1
    fi
    bp_launcher_status "$master" "$processes" "$mongodb"
}

# bp_drain_log <tee pid> — the launcher's last act before exit. Under the unit's
# KillMode=mixed, systemd SIGKILLs every process still in the cgroup the moment the
# launcher exits, tee included, so lines still in the pipe would be lost. Writes the
# final marker, closes the launcher's own ends of the log pipe (every other writer
# is already gone: bp_launcher_finish confirmed the Node processes, MongoDB is
# stopped), then waits for tee to reach EOF and exit. Bounded by BP_LOG_DRAIN_S: a
# writer that outlived the shutdown (MongoDB left running) keeps the pipe open, and
# the stop must not hang on it.
bp_drain_log()
{
    local tee=$1 deadline
    echo "starter.sh: launcher exiting with status ${BP_LAUNCHER_STATUS:-?}"
    [[ -n $tee ]] || return 0
    exec >/dev/null 2>&1
    deadline=$((${EPOCHREALTIME//[!0-9]/} + ${BP_LOG_DRAIN_S:-5} * 1000000))
    while kill -0 "$tee" 2>/dev/null && ((${EPOCHREALTIME//[!0-9]/} < deadline))
    do
        sleep 0.05
    done
    return 0
}
