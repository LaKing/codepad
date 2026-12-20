#!/bin/bash
## devpanel's modules tier, restart step: restarts only the threads the candidate's load touched, else the whole
## instance, and returns once what it restarted is ready. Called by testDrive.modules.restart as
##   bash @boilerplate/tooling/stage-reload.sh <instance>
## after stage-load.sh, whose changed-paths.tsv says what the load changed (the engine passes the restart
## command no paths). One line starting `stage-reload: ` names the branch taken and why:
##   SKIPPED  the load changed no file: nothing restarted
##   SCOPED   reload.sh --scoped-only restarted the threads that load the changed paths and waited for them
##            (per-wave ß.READY, then ready.sh over the whole instance), or found no thread loading them
##   FULL     restart.sh + ready.sh --wait 300, as before this script: the list is missing, the load asked for
##            it (the previous restart did not complete), the plan is a FULL RESTART (exit 3: @boilerplate/ code,
##            threads.mjs, a root file, …), or the scoped path failed in any way (a refusal, a thread not ready)
## Only a restart that ended ready removes restart-pending, so a drive killed or failed here makes the next load
## ask for a full restart (stage-load.sh). The ready step after this one re-checks the whole instance.
## Runs as the tier's account (root over SSH); the instance's scripts run as codepad with its pinned Node, and
## for a dynamic instance inside its unit's namespaces (stage-enter.sh). Unprivileged (test-stage-reload.sh)
## they run as the caller.
set -uo pipefail
instance=${1:?instance root}
TOOLING=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
source "$TOOLING/stage-enter.sh"
state=$instance/runtime/modules-tier
list=$state/changed-paths.tsv
pending=$state/restart-pending
T0=$(date +%s%N)
elapsed() { local d=$((($(date +%s%N) - T0) / 100000000)); echo "$((d / 10)).$((d % 10)) s"; }

## <script> <args>…: an instance script from its root, as codepad, with the instance's pinned Node.
as_instance()
{
    local body='cd "$1" && source @boilerplate/tooling/stage-node-env.sh "$1" && shift && exec bash "$@"'
    stage_enter "$instance" bash -c "$body" _ "$instance" "$@"
}

## The whole instance again. The base instance is a registered service and restart.sh asks its control socket.
## A dynamic instance has no registration (restart.sh would refuse, naming the missing one): its transient unit
## is stopped and started by the tree's own stage-instance.sh, which needs root, as the tier's account is.
restart_instance()
{
    if stage_is_dynamic "$instance"
    then
        bash "$TOOLING/stage-instance.sh" restart "$(stage_instance_field "$instance" name)"
    else
        as_instance restart.sh
    fi
}

settled()
{
    rm -f "$pending"
}

full()
{
    echo "stage-reload: FULL restart — $1"
    restart_instance || { echo "stage-reload: restart.sh failed ($(elapsed))"; exit 1; }
    as_instance @boilerplate/tooling/ready.sh --wait 300 || { echo "stage-reload: the instance did not become ready after the full restart ($(elapsed))"; exit 1; }
    settled
    echo "stage-reload: full restart ready in $(elapsed)"
    exit 0
}

[ -f "$list" ] || full "no changed-path list from the load step ($list)"
reasons=$(awk -F'\t' '$1 == "full" { print $2 }' "$list" | paste -sd ';' -)
[ -z "$reasons" ] || full "$reasons"
mapfile -t paths < <(awk -F'\t' '$1 == "path" { print $2 }' "$list")
if [ ${#paths[@]} -eq 0 ]
then
    settled
    echo "stage-reload: SKIPPED — the load changed no file, nothing restarted"
    exit 0
fi
echo "stage-reload: ${#paths[@]} changed path(s): $(printf '%s ' "${paths[@]:0:10}")$([ ${#paths[@]} -gt 10 ] && echo "…")"
out=$(mktemp)
trap 'rm -f "$out"' EXIT
as_instance @boilerplate/tooling/reload.sh --scoped-only --timeout 240 --task-timeout 300 "${paths[@]}" 2>&1 | tee "$out"
rc=${PIPESTATUS[0]}
case "$rc" in
    0)
        settled
        if grep -q '^reload: nothing to restart' "$out"
        then
            echo "stage-reload: SCOPED — no thread loads the changed paths, nothing restarted ($(elapsed))"
        else
            echo "stage-reload: SCOPED — $(grep -m1 '^reload: restarted' "$out" | sed 's/^reload: //') (total $(elapsed))"
        fi
        exit 0
        ;;
    3) full "the plan needs it: $(grep -m1 '^FULL RESTART — ' "$out" | sed 's/^FULL RESTART — //')" ;;
    *) full "the scoped reload failed (reload.sh exit $rc: $(grep -E '^(RELOAD FAILED|RELOAD REFUSED|reload: )' "$out" | tail -n 1))" ;;
esac
