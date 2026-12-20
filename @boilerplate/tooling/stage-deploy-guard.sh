#!/bin/bash
## Sourced by the remote part of deploy-release.sh: a deployment must not replace what running dynamic stage
## instances share with the base instance (@boilerplate/documentation/stage-instances.md, "Deployments").
##   bp_stage_drain <tooling-dir> <wait-seconds, or - for the default> <destroy: 0|1>
## Returns 0 when nothing an instance uses will be pulled away, 1 after printing why the deployment must not go on.
## Mechanism: the caller already holds the host's deployment lock exclusively, which keeps every new create
## out (create holds it shared). This function waits until no instance is in use (stage-instance.sh in-use), then
## takes the change lock, which `stage-instance.sh start` asks, and keeps it on descriptor 8 until the calling
## shell exits. Between the two a start could slip in, so it looks once more with the change lock held.
## Decision: an instance may still restart while the deployment only waits. Refusing that would fail the very
## run the deployment is waiting for, and nothing has been replaced yet.
## Decision: a lock, not a marker file. A deployment that dies leaves a marker behind and the instances blocked;
## a lock ends with its process.
## Full releases always take the lock. A failed reuse check can still replace a bound node_modules
## directory. The release can also run dnf.sh scripts or change the Node pin.
## quick-deploy.sh never: it refuses any change to manifests, npm.sh, dnf.sh, the Node pin and the root set,
## and its sync leaves out node_modules and the preserved paths, the only things of the base a unit can see.
## A host without the instances root is not a stage host: nothing is asked, taken or printed there.
bp_stage_drain()
{
    local tooling=$1 patience=$2 destroy=$3 instances=${STAGE_INSTANCES_ROOT:-/srv/stage-instances} lock=${STAGE_CHANGE_LOCK:-/run/lock/boilerplate-stage-change.lock}
    local deadline busy name announced='' destroyed=''
    [[ -d $instances ]] || return 0
    ## The override means "now" unless a wait is named with it.
    [[ -n $patience && $patience != - ]] || { if [[ $destroy = 1 ]]; then patience=0; else patience=900; fi; }
    deadline=$((SECONDS + patience))
    while :
    do
        busy=$(bash "$tooling/stage-instance.sh" in-use) || { echo "Stage instances: cannot list them ($tooling/stage-instance.sh in-use failed)" >&2; return 1; }
        if [[ -z $busy ]]
        then
            [[ -e $lock ]] || : > "$lock"
            exec 8< "$lock"
            flock -x -w 30 8 || { echo "Stage instances: $lock is held; another deployment is replacing shared dependencies" >&2; return 1; }
            busy=$(bash "$tooling/stage-instance.sh" in-use) || return 1
            if [[ -z $busy ]]
            then
                bash "$tooling/stage-instance.sh" invalidate || return 1
                echo "Stage instances: none in use; creates and starts are held until this deployment ends"
                return 0
            fi
            exec 8<&-
        fi
        if (( SECONDS >= deadline ))
        then
            if [[ $destroy != 1 || -n $destroyed ]]
            then
                echo "Deployment refused: stage instances still use this base instance's dependencies after ${patience} s:" >&2
                printf '%s\n' "$busy" | sed 's/^/  /' >&2
                echo "They belong to pipeline runs. Deploy when they ended, or add --destroy-instances: the run finds its instance gone and makes it again." >&2
                return 1
            fi
            while IFS=$'\t' read -r name _
            do
                echo "Stage instances: destroying $name (--destroy-instances)"
                bash "$tooling/stage-instance.sh" destroy "$name" || return 1
            done <<< "$busy"
            destroyed=1
            continue
        fi
        if [[ -z $announced ]]
        then
            echo "Stage instances in use; new ones are held, waiting up to ${patience} s for these to end:"
            printf '%s\n' "$busy" | sed 's/^/  /'
            announced=1
        fi
        sleep "${STAGE_DEPLOY_POLL:-5}"
    done
}

## A pipeline run's dependency manifests may be installed on this base ahead of its code (stage-instance.sh
## sync-deps; the marker runtime/stage-sync/marker lists each file with its sha256).
##   bp_stage_sync_same <project-dir> <image-dir>   0 when there is no marker, or the image brings exactly the
##                                                  marked manifests (the run was delivered); 1 otherwise, with
##                                                  the differing files on standard output; 1 with every listed
##                                                  file while an interrupted sync is pending (its install is unknown)
##   bp_stage_sync_clear <project-dir>              forget the marker and the kept own files
## quick-deploy.sh asks before it syncs: its sync would put the checkout's manifests beside the run's installed
## node_modules, and the base would not boot. A full release installs everything again, so it only clears.
## Neither touches runtime/stage-sync-unrestored: a release removes no system package either; an operator does.
bp_stage_sync_same()
{
    local image=$2 marker=$1/runtime/stage-sync/marker pending=$1/runtime/stage-sync/pending sum rel differ=0
    if [[ -f $pending ]]; then sed -n 's/^file=//p' "$pending"; return 1; fi
    [[ -f $marker ]] || return 0
    while read -r sum rel
    do
        [[ -f $image/$rel && $(sha256sum "$image/$rel" | cut -d' ' -f1) = "$sum" ]] || { printf '%s\n' "$rel"; differ=1; }
    done < <(sed -n 's/^file=//p' "$marker")
    return "$differ"
}
bp_stage_sync_clear()
{
    [[ ! -d $1/runtime/stage-sync ]] || { rm -rf -- "$1/runtime/stage-sync"; echo "Stage instances: the dependency sync marker is cleared"; }
}
