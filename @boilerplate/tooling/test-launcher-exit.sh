#!/bin/bash
# Offline evidence matrix for the launcher's exit status (core/launcher-exit.sh):
# a no-restart stop (core/exit-codes.sh) from ANY master, in any exit order, ends the
# wait, the other masters are stopped gracefully, and the code survives a failed
# cleanup; every other status keeps the earlier rules. Disposable setsid sleep
# masters; never invokes a service, the application or MongoDB.
set -uo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)
source "$here/core/shutdown-timing.sh"
source "$here/core/shutdown-runtime.sh"
source "$here/core/exit-codes.sh"
source "$here/core/launcher-exit.sh"
# shellcheck disable=SC2034 # read by bp_shutdown_processes
BP_LAUNCHER_WAIT_S=2
# shellcheck disable=SC2034
BP_LAUNCHER_CHILD_GRACE_S=1
# shellcheck disable=SC2034
BP_LAUNCHER_CONFIRM_S=1
code=$BP_EXIT_DATABASE_BACKUP_FAILED
registry=$(mktemp -d "${TMPDIR:-/tmp}/launcher-exit-XXXXXX")
log=$registry/stderr.log
trap 'rm -rf "$registry"' EXIT
failures=0
mongodb_calls=0
mongodb_result=0
mongodb_stop() { mongodb_calls=$((mongodb_calls + 1)); return "$mongodb_result"; }

expect()
{
    if [[ $2 == "$3" ]]
    then
        echo "ok   $1 ($2)"
    else
        echo "FAIL $1: expected $3, got $2" >&2
        failures=$((failures + 1))
    fi
}

# A master as starter.sh launches it: a direct child of this shell, leading its own group.
# A cooperative master leaves on TERM and records that it got one.
cooperative() { setsid bash -c 'trap "echo TERM >> $0.\$\$; kill \$s 2> /dev/null; exit 0" TERM; sleep 30 & s=$!; wait $s' "$registry/term" > /dev/null 2>&1 < /dev/null & }
exits() { setsid bash -c "sleep $1; exit $2" > /dev/null 2>&1 < /dev/null & }

# 1. a master exits with the no-restart code while a sibling master keeps running
cooperative; sibling=$!
exits 0.3 "$code"; failing=$!
sleep 0.1
bp_wait_masters "$sibling $failing"; waited=$?
expect "no-restart code ends the wait while a sibling runs" "$waited" "$code"
bp_alive "$sibling" && alive=yes || alive=no
expect "the sibling is still running when the wait returns" "$alive" yes
: > "$log"
mongodb_calls=0; mongodb_result=0
bp_launcher_finish "$waited" "$sibling $failing" "$registry" 1 2>> "$log"
expect "launcher status" "$BP_LAUNCHER_STATUS" "$code"
bp_alive "$sibling" && alive=yes || alive=no
expect "the sibling was stopped" "$alive" no
expect "the sibling got exactly one TERM" "$(cat "$registry/term.$sibling" 2> /dev/null | wc -l | tr -d ' ')" 1
grep -q SIGKILL "$log" && killed=yes || killed=no
expect "no KILL for a cooperative sibling" "$killed" no
expect "MongoDB stopped after the masters" "$mongodb_calls" 1

# 2. the first master exits with the code, the last one exits 0 later
exits 0.2 "$code"; first=$!
exits 0.6 0; last=$!
bp_wait_masters "$first $last"; waited=$?
expect "first exits $code, last exits 0" "$waited" "$code"
bp_launcher_finish "$waited" "$first $last" "$registry" 1 2> /dev/null
expect "launcher status" "$BP_LAUNCHER_STATUS" "$code"

# 3. the first master exits 0 early, the last exits with the code later
exits 0.1 0; first=$!
exits 0.5 "$code"; last=$!
bp_wait_masters "$first $last"; waited=$?
expect "first exits 0, last exits $code" "$waited" "$code"

# 4. the code survives a failed mongodb_stop, and the failure is logged
exits 0.1 "$code"; failing=$!
bp_wait_masters "$failing"; waited=$?
: > "$log"
mongodb_calls=0; mongodb_result=1
bp_launcher_finish "$waited" "$failing" "$registry" 1 2>> "$log"
expect "failed mongodb_stop keeps $code" "$BP_LAUNCHER_STATUS" "$code"
grep -q "# mongodb_stop failed" "$log" && logged=yes || logged=no
expect "mongodb_stop failure logged" "$logged" yes
grep -q "exiting $code (no-restart) despite cleanup failure" "$log" && logged=yes || logged=no
expect "no-restart exit despite cleanup failure logged" "$logged" yes

# 5. the code survives unconfirmed Node termination; MongoDB is then never stopped
: > "$log"
mongodb_calls=0; mongodb_result=0
(
    bp_shutdown_processes() { return 1; }
    bp_launcher_finish "$code" "" "$registry" 1 2>> "$log"
    echo "$BP_LAUNCHER_STATUS $mongodb_calls" > "$registry/case5"
)
read -r status calls < "$registry/case5"
expect "unconfirmed termination keeps $code" "$status" "$code"
expect "MongoDB untouched while termination is unconfirmed" "$calls" 0
grep -q "leaving MongoDB running: Node termination unconfirmed" "$log" && logged=yes || logged=no
expect "unconfirmed termination logged" "$logged" yes

# 6. regressions: every other status keeps the earlier rules
exits 0.1 0; one=$!
exits 0.2 0; two=$!
bp_wait_masters "$one $two"; waited=$?
expect "all masters exit 0" "$waited" 0
mongodb_result=0; bp_launcher_finish "$waited" "$one $two" "$registry" 1 2> /dev/null
expect "clean stop" "$BP_LAUNCHER_STATUS" 0
exits 0.4 0; one=$!
exits 0.1 1; two=$!
bp_wait_masters "$one $two"; waited=$?
expect "status of the last master in launch order" "$waited" 1
mongodb_result=1; bp_launcher_finish 0 "" "$registry" 1 2> /dev/null
expect "failed mongodb_stop without a no-restart code" "$BP_LAUNCHER_STATUS" 1
mongodb_result=0
(
    bp_shutdown_processes() { return 1; }
    bp_launcher_finish 0 "" "$registry" 1 2> /dev/null
    echo "$BP_LAUNCHER_STATUS" > "$registry/case6"
)
expect "unconfirmed termination without a no-restart code" "$(cat "$registry/case6")" 1
bp_launcher_finish 143 "" "$registry" "" 2> /dev/null
expect "signal stop status 143 unchanged" "$BP_LAUNCHER_STATUS" 143
(
    # As in starter.sh the trap only exits; the fixture also stops its own master.
    trap 'kill -TERM "$master" 2> /dev/null; exit 143' TERM
    cooperative; master=$!
    bp_wait_masters "$master"
) &
waiter=$!
sleep 0.3
kill -TERM "$waiter"
wait "$waiter"; waited=$?
expect "TERM during the wait exits through the trap" "$waited" 143

if (( failures > 0 ))
then
    echo "launcher exit checks FAILED: $failures" >&2
    exit 1
fi
echo "launcher exit checks passed (bash $BASH_VERSION)"
