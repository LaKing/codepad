#!/bin/bash
## Sourced by the stage-*.sh scripts: how a command reaches a stage instance, as codepad.
##   stage_enter <instance-root> <command> [args...]
## Three cases, decided from the instance itself:
##   - a dynamic instance (stage-instance.sh; it carries <root>/.stage-instance) runs in a transient unit with a
##     private network, PID and mount namespace: the command enters all three through the unit's main process.
##     ready.sh reads /proc/net/unix and the thread ports, which are per network namespace, and looks for mongod
##     processes in /proc, so run from the host it would report on the base instance's listeners and daemons.
##   - the base instance, called by root (the modules tier over SSH): runuser to codepad.
##   - an unprivileged caller (the offline regressions): the command runs as the caller.
## Pitfall: the entered command is not a member of the unit's cgroup. It is not counted in the unit's memory and
## a unit stop does not kill it, so only short commands (CLI calls, ready.sh, reload.sh) belong here.
## STAGE_NSENTER, STAGE_SYSTEMCTL, STAGE_PROC and STAGE_ENTER_WAIT exist for test-stage-enter.sh, which has no systemd to ask.

stage_instance_marker()
{
    printf '%s/.stage-instance' "$1"
}

## <instance-root>: the value of one key of the marker (name, unit, base, golden, candidate, framework, created).
stage_instance_field()
{
    sed -n "s/^$2=//p" "$(stage_instance_marker "$1")" | head -n 1
}

stage_is_dynamic()
{
    [ -f "$(stage_instance_marker "$1")" ]
}

stage_enter()
{
    local instance=$1; shift
    if [ "$(id -u)" -ne 0 ]
    then
        "$@"
        return
    fi
    if ! stage_is_dynamic "$instance"
    then
        runuser -u codepad -- "$@"
        return
    fi
    stage_enter_unit "$(stage_instance_field "$instance" unit)" "$@"
}

## <pid>: whether the process is in network, PID and mount namespaces of its own. With PrivatePIDs= systemd starts the
## unit through a helper process that is still in the host's PID namespace, and then names its child as the main
## process. A command that entered the helper would report on the host, so such a process counts as not ready.
stage_unit_process_ready()
{
    local kind own theirs
    for kind in net pid mnt
    do
        own=$(readlink "${STAGE_PROC:-/proc}/self/ns/$kind") || return 1
        theirs=$(readlink "${STAGE_PROC:-/proc}/$1/ns/$kind") || return 1
        [ "$own" != "$theirs" ] || return 1
    done
}

## <unit> <command> [args...]: runs the command in the unit's namespaces, once.
## Just after a start the main process can change or be absent for a moment (nsenter: cannot open /proc/<pid>/ns/net).
## That is tried again with the unit's present main process for up to STAGE_ENTER_WAIT seconds, but only while the
## unit is active or activating. The proof that the command did not start is an empty mark: the last step before the
## command writes it to descriptor 3. After the mark nothing is repeated, whatever the command returned.
## stage-selftest-call.mjs reads "; the command did not start" at the end of both messages below.
stage_enter_unit()
{
    local unit=$1; shift
    local wait=${STAGE_ENTER_WAIT:-20} home out mark pid state rc deadline why
    home=$(getent passwd codepad | cut -d: -f6)
    deadline=$((SECONDS + wait))
    while :
    do
        pid=$("${STAGE_SYSTEMCTL:-systemctl}" show -p MainPID --value -- "$unit" 2> /dev/null || true)
        why="it has no main process"
        if [ -n "$pid" ] && [ "$pid" != 0 ]
        then
            why="its main process $pid was gone or not in the namespaces of the unit"
            if stage_unit_process_ready "$pid" 2> /dev/null
            then
                rc=0
                exec {out}>&1
                ## setpriv, not runuser: inside the unit's mount namespace the home is an empty tmpfs and no PAM session is
                ## wanted. HOME is named because nvm and mongosh resolve their state from it.
                mark=$("${STAGE_NSENTER:-nsenter}" -t "$pid" -n -p -m -- setpriv --reuid=codepad --regid=codepad --init-groups --inh-caps=-all env HOME="$home" USER=codepad LOGNAME=codepad \
                    bash -c 'printf started >&3 || exit 1; exec 3>&-; exec "$@"' stage-enter "$@" 3>&1 >&"$out" {out}>&-) || rc=$?
                exec {out}>&-
                [ -z "$mark" ] || return "$rc"
                why="nsenter ended with $rc before the command started"
            fi
        fi
        state=$("${STAGE_SYSTEMCTL:-systemctl}" show -p ActiveState --value -- "$unit" 2> /dev/null || true)
        if [ "$state" != active ] && [ "$state" != activating ]
        then
            echo "stage-enter: $unit is not running (${state:-state unknown}), so there is no namespace to enter; the command did not start" >&2
            return 1
        fi
        if [ "$SECONDS" -ge "$deadline" ]
        then
            echo "stage-enter: $unit is $state, but no command could enter it in $wait s: $why; the command did not start" >&2
            return 1
        fi
        echo "stage-enter: $why; $unit is $state, trying again" >&2
        sleep 0.5
    done
}
