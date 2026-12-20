#!/bin/bash
## Dynamic stage instances: a warm, isolated copy of the application per pipeline run, beside the base instance
## that people use. Description: @boilerplate/documentation/stage-instances.md. Run as root on the stage host.
##   stage-instance.sh create <name> <candidate-dir>   build the instance (stage-instance-create.sh); starts nothing
##   stage-instance.sh start <name>                    start it in a transient unit; returns once systemd started it
##   stage-instance.sh ready <name> [--wait S]         ready.sh inside it
##   stage-instance.sh exec <name> -- <command>...     a command inside its namespaces, as codepad, from its root
##   stage-instance.sh status <name>                   unit state, age, memory, CPU, tasks
##   stage-instance.sh stop|restart <name>             stop (or stop and start) the unit; the directory stays
##   stage-instance.sh destroy <name>                  stop, prove nothing runs in it, remove the directory
##   stage-instance.sh list                            every instance with its unit state
##   stage-instance.sh gc [--max-age-hours N]          destroy instances without a live unit or older than N h (12)
##   stage-instance.sh sync-deps <candidate> …         install a run's changed dependency manifests on the base
##                                                     (stage-instance-sync.sh; --revert, --status)
##   stage-instance.sh deps-check                      does the base run the dependency manifests its release
##                                                     receipt records (stage-deps-receipt.mjs); read-only
##   stage-instance.sh in-use                         the instances a dependency-changing deployment waits for
##   stage-instance.sh invalidate                      mark every instance that is not running as stale (the base's
##                                                     dependencies were replaced); stage-deploy-guard.sh calls both
## The modules-tier scripts take the instance root, $STAGE_INSTANCES_ROOT/<name>, and find the unit themselves
## (stage-enter.sh).
## Decision: a transient SERVICE (systemd-run --unit), not a scope. A scope adopts processes the caller forked,
## so it would die with the SSH session that made it and could not carry User=, PrivateNetwork= or the mount
## rules; a service is forked by systemd, keeps running when the caller leaves, and its cgroup gives the limits
## and the kill of the whole tree (KillMode=mixed, as the installed unit: starter.sh gets TERM and stops
## MongoDB last, the rest is killed after TimeoutStopSec). Nothing is written to /etc; --collect drops the unit
## when it ends, also failed, so "the unit is gone" is the one fact gc reads.
## Isolation: PrivateNetwork (the usual ports never meet the base instance's and nothing leaves the host),
## PrivatePIDs (ready.sh and the MongoDB start look through /proc for other mongod processes: inside, only the
## instance's own exist),
## /srv and the home replaced by empty file systems with only the instance (read-write), the shared paths of
## the base and the Node installation (read-only) bound back: the candidate cannot read the base instance's
## secrets, config or data, the golden copy, another instance or a devpanel check directory.
## Exit codes: 0 done, 1 failure, 2 usage, 3 (create) the candidate needs an install, 4 (start) the cap is reached,
## 5 (start) a deployment is replacing the shared dependencies right now: start again when it ended,
## 6 (start) one replaced them after the instance was created: destroy it and create it again,
## 8 (deps-check) the base does not run what its receipt records (1 there: no receipt, so it cannot tell).
set -euo pipefail
TOOLING=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
source "$TOOLING/stage-instance-lib.sh"
usage() { sed -n '2,20p' "${BASH_SOURCE[0]}" | sed 's/^## \{0,1\}//' >&2; exit 2; }
verb=${1:-}; [ -n "$verb" ] || usage; shift

known()
{
    valid_name "$1"
    owned_instance "$1" || die "no instance named $1 under $STAGE_INSTANCES_ROOT"
}

start()
{
    local name=$1 root unit home node_bin live shared other path
    root=$(instance_root "$name"); unit=$(unit_of "$name")
    stage_lock
    if unit_live "$name"; then die "$unit is already $(unit_state "$name")"; fi
    live=0
    for other in $(instance_names); do if unit_live "$other"; then live=$((live + 1)); fi; done
    [ "$live" -lt "$STAGE_INSTANCE_CAP" ] || die "$live instances are running and the cap is $STAGE_INSTANCE_CAP (STAGE_INSTANCE_CAP): destroy one, or run gc" 4
    ## Asked under the instances lock, which the deployment's own last look for running instances takes too: either
    ## it sees this unit and goes on waiting, or it holds the change lock already and this start is refused.
    ## Ten seconds ride out that last look when it finds an instance and lets go again. Not kept: once the unit
    ## runs, it is the unit the deployment waits for.
    [ ! -e "$root/runtime/stage-instance/stale" ] || die "the base instance's dependencies were replaced after $name was created ($(cat "$root/runtime/stage-instance/stale")): destroy it and create it again" 6
    host_lock "$STAGE_CHANGE_LOCK" 7 shared "${STAGE_CHANGE_LOCK_WAIT:-10}" || die "a deployment is replacing the dependencies this instance shares with the base instance: start it again when the deployment ended" 5
    exec 7<&-
    overlay_mount "$name"
    home=$(getent passwd "$STAGE_USER" | cut -d: -f6)
    node_bin=$(source "$root/@boilerplate/tooling/stage-node-env.sh" "$root" && printf '%s' "$NODE_BIN")
    shared=()
    while IFS= read -r path; do [ -z "$path" ] || shared+=(-p "BindReadOnlyPaths=$path"); done < "$root/runtime/stage-instance/shared.list"
    [ ! -d "$home/.nvm" ] || shared+=(-p "BindReadOnlyPaths=$home/.nvm")
    "$STAGE_SYSTEMD_RUN" --unit="$unit" --collect --quiet --description="Boilerplate stage instance $name ($root)" \
        -p User="$STAGE_USER" -p Group="$STAGE_USER" -p WorkingDirectory="$root" \
        -p PrivateNetwork=yes -p PrivatePIDs=yes -p NoNewPrivileges=yes -p CapabilityBoundingSet=CAP_NET_BIND_SERVICE -p AmbientCapabilities=CAP_NET_BIND_SERVICE \
        -p ProtectSystem=strict -p PrivateTmp=yes -p "TemporaryFileSystem=/srv:ro" -p "TemporaryFileSystem=$home:mode=0700,uid=$(id -u "$STAGE_USER"),gid=$(id -g "$STAGE_USER")" \
        -p "BindPaths=$root" "${shared[@]}" \
        -p MemoryHigh="$STAGE_INSTANCE_MEMORY_HIGH" -p MemoryMax="$STAGE_INSTANCE_MEMORY_MAX" -p CPUQuota="$STAGE_INSTANCE_CPU_QUOTA" -p RuntimeMaxSec="$STAGE_INSTANCE_LIFETIME" \
        -p KillMode=mixed -p TimeoutStopSec=90 -p SuccessExitStatus=143 -p LimitNOFILE=infinity -p StandardInput=null \
        --setenv=NODE_BIN="$node_bin" --setenv=NODE_ENV="${STAGE_INSTANCE_NODE_ENV:-development}" --setenv=BOILERPLATE_INSTANCE=ephemeral \
        --setenv=PATH="$(dirname "$node_bin"):/usr/bin:/bin" --setenv=HOME="$home" \
        /bin/bash "$root/@boilerplate/starter.sh" || die "systemd did not start $unit"
    date +%s > "$root/runtime/stage-instance/started"
    echo "stage-instance: started $name as $unit (limits $STAGE_INSTANCE_MEMORY_MAX, $STAGE_INSTANCE_CPU_QUOTA, lifetime $STAGE_INSTANCE_LIFETIME)"
}

stop()
{
    local name=$1 unit waited=0
    unit=$(unit_of "$name")
    if unit_live "$name"; then "$STAGE_SYSTEMCTL" stop -- "$unit" || true; fi
    ## systemctl stop returns when the stop job ends; the cgroup is empty only once the unit is no longer live.
    while unit_live "$name"
    do
        [ "$waited" -lt 120 ] || die "$unit is still $(unit_state "$name") 120 s after the stop"
        sleep 1; waited=$((waited + 1))
    done
    overlay_umount "$name"
}

destroy()
{
    local name=$1 root left
    root=$(instance_root "$name")
    stop "$name"
    left=$(strays "$root")
    [ -z "$left" ] || die "processes still work inside $root (pids $left): entered commands the unit does not own; they are not killed here, and the directory stays"
    rm -rf --one-file-system -- "$root"
    echo "stage-instance: destroyed $name"
}

## <name>: one line. Memory and CPU are the unit's cgroup, so the whole tree with MongoDB.
describe()
{
    local name=$1 root unit state created age mem cpu tasks
    root=$(instance_root "$name"); unit=$(unit_of "$name"); state=$(unit_state "$name")
    created=$(stage_instance_field "$root" created); age=$(( ($(date +%s) - ${created:-0}) / 60 ))
    mem=$("$STAGE_SYSTEMCTL" show -p MemoryCurrent --value -- "$unit" 2> /dev/null || true)
    cpu=$("$STAGE_SYSTEMCTL" show -p CPUUsageNSec --value -- "$unit" 2> /dev/null || true)
    tasks=$("$STAGE_SYSTEMCTL" show -p TasksCurrent --value -- "$unit" 2> /dev/null || true)
    [[ "$mem" =~ ^[0-9]+$ ]] && mem="$((mem / 1048576)) MiB" || mem="-"
    [[ "$cpu" =~ ^[0-9]+$ ]] && cpu="$((cpu / 1000000000)) s" || cpu="-"
    [[ "$tasks" =~ ^[0-9]+$ ]] || tasks="-"
    printf '%s\t%s\tage %s min\tmemory %s\tcpu %s\ttasks %s\t%s\n' "$name" "$state" "$age" "$mem" "$cpu" "$tasks" "$root"
}

## After a deployment replaced the shared dependencies: an instance that was not running kept code checked against
## the old manifests. It is not removed here (it may be somebody's evidence); start refuses it.
invalidate()
{
    local name root marked=0
    stage_lock
    for name in $(instance_names)
    do
        unit_live "$name" && continue
        root=$(instance_root "$name")
        printf 'deployment of %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$root/runtime/stage-instance/stale"
        marked=$((marked + 1))
    done
    echo "stage-instance: $marked stopped instance(s) marked stale"
}

## Whether the base runs the dependency set its release receipt records. `dependencies.sh verify` proves the
## installed trees match the manifests on disk (read-only, as at boot); stage-deps-receipt.mjs then compares those
## manifests with the receipt and the sync marker and prints the verdict. STAGE_DEPS_VERIFY and STAGE_NODE stand in
## for the verify and the base's Node in test-stage-deps-receipt.sh.
deps_check()
{
    local base verified rc=0 node
    base=$(stage_base)
    if [ -n "${STAGE_DEPS_VERIFY:-}" ]; then verified=$("$STAGE_DEPS_VERIFY" "$base" 2>&1) || rc=$?
    else verified=$(stage_enter "$base" bash -c 'cd "$1" && source @boilerplate/tooling/stage-node-env.sh "$1" && shift && exec "$@"' _ "$base" bash @boilerplate/tooling/dependencies.sh verify --quiet 2>&1) || rc=$?
    fi
    if [ "$rc" -eq 0 ]; then verified=ok; else verified=$(printf '%s\n' "$verified" | tail -n 5); fi
    node=${STAGE_NODE:-$(source "$base/@boilerplate/tooling/stage-node-env.sh" "$base" && printf '%s' "$NODE_BIN")}
    exec "$node" "$TOOLING/stage-deps-receipt.mjs" "$base" "${verified:-verify failed without output}"
}

gc()
{
    local hours=12 name root created age removed=0 kept=0
    if [ "${1:-}" = --max-age-hours ]; then hours=${2:?hours}; fi
    [[ "$hours" =~ ^[0-9]+$ ]] || die "--max-age-hours takes a whole number" 2
    stage_lock
    for name in $(instance_names)
    do
        root=$(instance_root "$name")
        created=$(stage_instance_field "$root" created); age=$(( $(date +%s) - ${created:-0} ))
        if [ "$age" -ge $((hours * 3600)) ]
        then
            echo "gc: $name is $((age / 3600)) h old (limit $hours h)"; destroy "$name"; removed=$((removed + 1))
        elif ! unit_live "$name" && [ "$age" -ge "$STAGE_INSTANCE_GRACE" ]
        then
            ## The grace: an instance between create and start has no unit yet.
            echo "gc: $name has no live unit ($(unit_state "$name"))"; destroy "$name"; removed=$((removed + 1))
        else
            kept=$((kept + 1))
        fi
    done
    echo "gc: removed $removed, kept $kept under $STAGE_INSTANCES_ROOT"
}

case "$verb" in
    create) exec bash "$TOOLING/stage-instance-create.sh" "$@" ;;
    sync-deps) exec bash "$TOOLING/stage-instance-sync.sh" "$@" ;;
    deps-check) deps_check ;;
    list) for name in $(instance_names); do describe "$name"; done ;;
    gc) need_root; gc "$@" ;;
    in-use) [ -d "$STAGE_INSTANCES_ROOT" ] || exit 0; stage_lock; instances_in_use ;;
    invalidate) need_root; invalidate ;;
    start|stop|restart|destroy|status|ready|exec)
        name=${1:-}; [ -n "$name" ] || usage; shift
        known "$name"
        root=$(instance_root "$name")
        inside='cd "$1" && source @boilerplate/tooling/stage-node-env.sh "$1" && shift && exec "$@"'
        case "$verb" in
            status) describe "$name" ;;
            start) need_root; start "$name" ;;
            stop) need_root; stop "$name"; echo "stage-instance: stopped $name" ;;
            restart) need_root; stage_lock; stop "$name"; start "$name" ;;
            destroy) need_root; stage_lock; destroy "$name" ;;
            ready) need_root; stage_enter "$root" bash -c "$inside" _ "$root" bash @boilerplate/tooling/ready.sh "$@" ;;
            exec)
                need_root
                [ "${1:-}" = -- ] && shift
                [ $# -gt 0 ] || usage
                stage_enter "$root" bash -c "$inside" _ "$root" "$@"
                ;;
        esac
        ;;
    *) usage ;;
esac
