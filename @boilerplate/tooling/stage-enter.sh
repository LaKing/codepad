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
## STAGE_NSENTER and STAGE_SYSTEMCTL exist for test-stage-instance.sh, which has no systemd to ask.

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
    local unit pid
    unit=$(stage_instance_field "$instance" unit)
    pid=$("${STAGE_SYSTEMCTL:-systemctl}" show -p MainPID --value -- "$unit" 2> /dev/null || true)
    if [ -z "$pid" ] || [ "$pid" = 0 ]
    then
        echo "stage-enter: $unit is not running, so there is no namespace to enter for $instance" >&2
        return 1
    fi
    ## setpriv, not runuser: inside the unit's mount namespace the home is an empty tmpfs and no PAM session is
    ## wanted. HOME is named because nvm and mongosh resolve their state from it.
    "${STAGE_NSENTER:-nsenter}" -t "$pid" -n -p -m -- setpriv --reuid=codepad --regid=codepad --init-groups --inh-caps=-all env HOME="$(getent passwd codepad | cut -d: -f6)" USER=codepad LOGNAME=codepad "$@"
}
