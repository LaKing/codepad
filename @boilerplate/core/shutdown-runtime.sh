# @DOC Launcher-side shutdown ordering, sourced by starter.sh after
# shutdown-timing.sh. bp_shutdown_processes "<master pids>" "<registry dir>"
# terminates every OWNED Node process and returns 0 only when their termination
# is CONFIRMED within bounded time; the caller stops MongoDB only then.
#
# Ownership has two authoritative sources, neither a one-time poll:
#   1. each master leads its own process group (starter.sh launches it with
#      setsid), so `pgrep -g <master pid>` lists every thread it forked — a
#      thread orphaned by a master that forked and died between two looks is
#      still in that group;
#   2. the registry the master writes at fork time (core/process-registry.mjs):
#      <registry>/<pid>.json with the kernel start time, so an entry whose pid
#      now belongs to another process (PID reuse) is recognised and ignored.
# Every pid is remembered together with its start time and only ever signalled
# while the host still reports that start time.
#
# Every wait is bounded: TERM once (the master's "signal during shutdown forces
# the exit" rule must not be tripped by us), BP_LAUNCHER_WAIT_S for the masters
# to leave on their own, KILL, a bounded confirmation; the orphaned threads get
# BP_LAUNCHER_CHILD_GRACE_S, KILL, a bounded confirmation. `wait` (reaping) is
# only ever called for a child already confirmed exited — never for a process
# that might sit in uninterruptible I/O. A zombie counts as exited.
#
# The BP_LAUNCHER_*_S budgets are seconds, whole or fractional ("8", "0.3"), and
# every deadline is kept in milliseconds of $EPOCHREALTIME: whole `$SECONDS` ticks
# would let a 1 s budget expire almost at once when it starts late in a tick.
# shutdown-timing.sh keeps whole seconds because shutdown.mjs parses it as integers.

# bp_now_ms — sets BP_NOW_MS to the wall clock in milliseconds, without a subshell.
# EPOCHREALTIME's separator follows the locale's decimal point, hence [.,].
bp_now_ms()
{
    local t=${EPOCHREALTIME/[.,]/}
    BP_NOW_MS=$(( 10#$t / 1000 ))
}

# bp_seconds_ms <seconds> <var> — sets <var> to the budget in whole milliseconds;
# returns 1 for anything but a non-negative decimal number.
bp_seconds_ms()
{
    [[ $1 =~ ^([0-9]*)(\.([0-9]*))?$ && -n "${BASH_REMATCH[1]}${BASH_REMATCH[3]}" ]] || return 1
    local int=${BASH_REMATCH[1]:-0} frac="${BASH_REMATCH[3]}000"
    printf -v "$2" '%d' $(( 10#$int * 1000 + 10#${frac:0:3} ))
}

source "$(cd -P "$(dirname "${BASH_SOURCE[0]}")" && pwd)/../platform/host.sh" || return 1
bp_starttime() { bp_host_starttime "$1"; }

# bp_alive <pid> [<starttime>] — running (not a zombie) and, when a start time
# is known, still the same process.
bp_alive() { bp_host_alive "$@"; }

# Entries are "pid:starttime". bp_owned_now <masters> <registry> prints the
# current owned set: every live member of each master's process group, plus
# every registry entry whose recorded start time still matches.
bp_owned_now()
{
    local masters="$1" registry="$2" m p st file members token record
    local pid_field='"pid":([1-9][0-9]*)' time_field='"starttime":([0-9]+)'
    for m in $masters
    do
        members=$(bp_host_group "$m") || { echo "# cannot confirm process group $m" >&2; return 2; }
        for p in $members
        do
            [[ "$p" == "$m" ]] && continue
            st=$(bp_starttime "$p") || {
                if [[ $? == 2 ]]; then echo "# cannot confirm group member $p of $m" >&2; return 2; fi
                continue
            }
            echo "$p:$st"
        done
    done
    if [[ -n "$registry" && -d "$registry" ]]
    then
        for file in "$registry"/*.json
        do
            [[ -f "$file" ]] || continue
            # The master unlinks these files while children exit. Read both fields from one published record.
            if ! { record=$(<"$file"); } 2>/dev/null
            then
                [[ ! -e "$file" ]] && continue
                echo "# cannot read ownership record $file" >&2
                return 2
            fi
            if [[ ! $record =~ $pid_field ]]
            then
                bp_host_unstamped && continue
                echo "# invalid ownership record $file" >&2
                return 2
            fi
            p=${BASH_REMATCH[1]}
            st=""
            if [[ $record =~ $time_field ]]; then st=${BASH_REMATCH[1]}; fi
            token=$(bp_starttime "$p" 2>/dev/null) || {
                if [[ $? == 2 ]]; then echo "# cannot confirm registered process $p" >&2; return 2; fi
                token=""
            }
            if [[ -z "$st" ]] && ! bp_host_unstamped
            then
                [[ -z "$token" ]] || { echo "# missing start time for live process $p" >&2; return 2; }
                rm -f "$file"
                continue
            fi
            if [[ -n "$st" && "$token" != "$st" ]]
            then
                rm -f "$file"   # stale: the pid is gone or reused
                continue
            fi
            echo "$p:${st:-$token}"
        done
    fi
}

bp_entry_alive()
{
    bp_alive "${1%%:*}" "${1#*:}"
}

bp_any_entry_alive()
{
    local e
    for e in $1
    do
        bp_entry_alive "$e" && return 0
        [[ $? == 2 ]] && return 0
    done
    return 1
}

bp_merge()
{
    # union of two entry lists, one per line
    printf '%s\n' $1 $2 | sort -u | tr '\n' ' '
}

bp_shutdown_processes()
{
    local masters="$1" registry="${2:-}" token snapshot
    local wait_s=${BP_LAUNCHER_WAIT_S:-8} grace_s=${BP_LAUNCHER_CHILD_GRACE_S:-3} confirm_s=${BP_LAUNCHER_CONFIRM_S:-2}
    local wait_ms grace_ms confirm_ms master_entries="" owned="" m e deadline
    # An unparsable override must not turn a bound into "no wait at all".
    bp_seconds_ms "$wait_s" wait_ms || { echo "# BP_LAUNCHER_WAIT_S='$wait_s' is not a number of seconds — using 8" >&2; wait_s=8 wait_ms=8000; }
    bp_seconds_ms "$grace_s" grace_ms || { echo "# BP_LAUNCHER_CHILD_GRACE_S='$grace_s' is not a number of seconds — using 3" >&2; grace_s=3 grace_ms=3000; }
    bp_seconds_ms "$confirm_s" confirm_ms || { echo "# BP_LAUNCHER_CONFIRM_S='$confirm_s' is not a number of seconds — using 2" >&2; confirm_s=2 confirm_ms=2000; }
    for m in $masters
    do
        token=$(bp_host_master_token "$m" 2>/dev/null) || { [[ $? != 2 ]] || return 1; token=""; }
        if [[ -n "$token" ]] || bp_host_unstamped; then master_entries+="$m:$token "; fi
    done
    snapshot=$(bp_owned_now "$masters" "$registry") || return 1
    owned=$(bp_merge "$owned" "$snapshot")

    for e in $master_entries
    do
        bp_entry_alive "$e" && kill -TERM "${e%%:*}" 2>/dev/null
    done
    bp_now_ms
    deadline=$(( BP_NOW_MS + wait_ms ))
    while bp_now_ms && (( BP_NOW_MS < deadline )) && bp_any_entry_alive "$master_entries"
    do
        snapshot=$(bp_owned_now "$masters" "$registry") || return 1
        owned=$(bp_merge "$owned" "$snapshot")
        sleep 0.2
    done
    for e in $master_entries
    do
        if bp_entry_alive "$e"
        then
            echo "# master ${e%%:*} did not exit within ${wait_s}s — SIGKILL" >&2
            kill -KILL "${e%%:*}" 2>/dev/null || true
        fi
    done
    bp_now_ms
    deadline=$(( BP_NOW_MS + confirm_ms ))
    while bp_now_ms && (( BP_NOW_MS < deadline )) && bp_any_entry_alive "$master_entries"
    do
        sleep 0.1
    done
    # Reap ONLY confirmed-exited masters: a process still alive (possibly in
    # uninterruptible I/O) is never waited on.
    for e in $master_entries
    do
        bp_entry_alive "$e" && continue
        [[ $? != 2 ]] || { echo "# cannot confirm exit of master ${e%%:*}" >&2; return 1; }
        wait "${e%%:*}" 2>/dev/null || true
    done
    snapshot=$(bp_owned_now "$masters" "$registry") || return 1
    owned=$(bp_merge "$owned" "$snapshot")

    bp_now_ms
    deadline=$(( BP_NOW_MS + grace_ms ))
    while bp_now_ms && (( BP_NOW_MS < deadline )) && bp_any_entry_alive "$owned"
    do
        snapshot=$(bp_owned_now "$masters" "$registry") || return 1
        owned=$(bp_merge "$owned" "$snapshot")
        sleep 0.2
    done
    for e in $owned
    do
        if bp_entry_alive "$e"
        then
            echo "# thread ${e%%:*} outlived its master — SIGKILL" >&2
            kill -KILL "${e%%:*}" 2>/dev/null || true
        fi
    done
    bp_now_ms
    deadline=$(( BP_NOW_MS + confirm_ms ))
    while bp_now_ms && (( BP_NOW_MS < deadline )) && bp_any_entry_alive "$master_entries $owned"
    do
        sleep 0.1
    done
    if bp_any_entry_alive "$master_entries $owned"
    then
        echo "# termination could not be confirmed within ${confirm_s}s — owned Node process(es) still alive; MongoDB must not be stopped" >&2
        return 1
    fi
    if [[ -n "$registry" && -d "$registry" ]]
    then
        for e in $owned
        do
            rm -f "$registry/${e%%:*}.json"
        done
    fi
    return 0
}
