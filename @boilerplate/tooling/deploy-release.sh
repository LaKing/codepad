#!/bin/bash
# Deploy the project; all runtime operations execute over SSH.
# Called by application wrappers: <source> <deployment> [--skip-install]
# [--no-start (development-mode instances only)] [--keep-backups N] [--candidate <dir> --receipt-sha256 <hash>]
# [--instances-wait SECONDS] [--destroy-instances] (a stage host with dynamic instances: stage-deploy-guard.sh)
# Without --candidate it deploys a snapshot of the WORKING TREES as they are now —
# everyone's work, committed or not (humans, agents, devpanel patches). A pinned
# candidate/receipt pair can still be given to redeploy an exact earlier image.
# Cold backups share unchanged files with the previous complete backup (hard links)
# and only the N newest complete backups are retained afterwards (default 2).
# <deployment> is a name in the application's deployments.txt (deployment-target.sh). Production or development is the
# NODE_ENV in the Environment of the project.service that runs in the resolved root (bp_service_gate), read before
# anything is created on the host and again under the host lock. A mode set through an EnvironmentFile, or a drop-in using one, is not resolved.
# Every non-zero exit leaves a failure line naming the line and the step or
# command (audit 606): deliberate refusals go through fail(), anything else
# through the ERR trap, and the EXIT trap reports an exit neither recorded.
# BASH_COMMAND is the unexpanded source text, so no variable value is printed.
# Only its first line is printed: for the SSH step it includes the whole remote heredoc.
set -Eeuo pipefail
# BEGIN failure reporting
REPORTED=''
LOG=''
STAGE=''
NL=$'\n'
fail()
{
    REPORTED=1
    echo "Release failed at line ${BASH_LINENO[0]}: $*${LOG:+; inspect $LOG}. No automatic rollback." >&2
    exit 1
}
trap 'status=$?; REPORTED=1; echo "Release failed at line $LINENO: ${BASH_COMMAND%%$NL*} (exit $status)${LOG:+; inspect $LOG}. No automatic rollback." >&2' ERR
trap 'status=$?; [[ -z $STAGE ]] || rm -rf -- "$STAGE"; ((status == 0)) || [[ -n $REPORTED ]] || echo "Release failed (exit $status) with no recorded step${LOG:+; inspect $LOG}." >&2' EXIT
# END failure reporting
[[ $# -ge 2 ]] || fail 'Usage: deploy-release.sh <source> <deployment> [options]'
SOURCE=$(cd -- "$1" && pwd -P)
ENVIRONMENT=$2
shift 2
# Every hand-off starts in the source checkout, never in root's unreadable cwd.
cd -- "$SOURCE"
if [[ $EUID -eq 0 ]]
then
    shopt -s execfail
    exec runuser -u codepad -- bash "$SOURCE/@boilerplate/tooling/deploy-release.sh" "$SOURCE" "$ENVIRONMENT" "$@" || fail 'cannot hand off to codepad'
fi
[[ $(id -un) = codepad ]] || fail 'Run as codepad or root'
source "$SOURCE/@boilerplate/tooling/deploy-output.sh"
source "$SOURCE/@boilerplate/tooling/deployment-target.sh"
source "$SOURCE/@boilerplate/tooling/service-control-sync.sh"
resolve_deploy_target "$ENVIRONMENT"
# Local file names only, so two names of one deployment share its lock; every destination uses HOST as declared.
LABEL=${HOST%%.*}
LABEL=${LABEL,,}
CANDIDATE=''
RECEIPT_SHA=''
INSTALL=1
START=1
KEEP_BACKUPS=2
# Never empty: ssh joins the remote arguments with spaces, so an empty one would vanish and shift the rest.
INSTANCES_WAIT=-
DESTROY_INSTANCES=0
while [[ $# -gt 0 ]]
do
    case "$1" in
        --candidate) CANDIDATE=${2:?Missing candidate}; shift 2 ;;
        --receipt-sha256) RECEIPT_SHA=${2:?Missing receipt hash}; shift 2 ;;
        --skip-install) INSTALL=0; shift ;;
        --no-start) START=0; shift ;;
        --keep-backups) KEEP_BACKUPS=${2:?Missing backup count}; shift 2 ;;
        --instances-wait) INSTANCES_WAIT=${2:?Missing seconds}; shift 2 ;;
        --destroy-instances) DESTROY_INSTANCES=1; shift ;;
        --verbose|-v) export BP_DEPLOY_VERBOSE=1; shift ;;
        *) fail "Unknown argument: $1" ;;
    esac
done
[[ $KEEP_BACKUPS =~ ^[1-9][0-9]*$ && $INSTANCES_WAIT =~ ^(-|[0-9]+)$ && ( -z $CANDIDATE && -z $RECEIPT_SHA || -d $CANDIDATE && $RECEIPT_SHA =~ ^[a-f0-9]{64}$ ) ]] \
    || fail 'Usage: [--skip-install] [--no-start] [--keep-backups N>=1] [--candidate DIR --receipt-sha256 SHA256] [--instances-wait SECONDS] [--destroy-instances]'
mkdir -p "$SOURCE/runtime/temporary" "$SOURCE/runtime/log"
preparation=check
if [[ -z $CANDIDATE ]]
then
    preparation=build
    # Snapshot the working trees: framework collections from the framework checkout
    # the application links to, application roots from the application checkout.
    FRAMEWORK=$(cd -- "$(dirname -- "$(readlink -f "$SOURCE/@boilerplate")")" && pwd -P)
    CANDIDATE="$SOURCE/runtime/temporary/release-$LABEL-$(date +%Y%m%d-%H%M%S)"
    node "$SOURCE/@boilerplate/tooling/release-image.mjs" prepare --worktree --framework "$FRAMEWORK" --application "$SOURCE" --output "$CANDIDATE" > /dev/null
    RECEIPT_SHA=$(sha256sum "$CANDIDATE/receipt.json" | cut -d' ' -f1)
    node "$SOURCE/@boilerplate/tooling/release-image.mjs" summary "$CANDIDATE/receipt.json"
    # Keep the three newest automatic snapshots of this deployment (whole dates: another label may start with this one).
    ls -1d "$SOURCE/runtime/temporary/release-$LABEL-"[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9] 2> /dev/null | sort | head -n -3 | while read -r old
    do
        rm -rf -- "$old"
    done
fi
exec 9>"$SOURCE/runtime/temporary/$LABEL.lock"
flock -n 9 || fail 'Another deployment owns the lock'
STAGE=$(mktemp -d "$SOURCE/runtime/temporary/release.XXXXXXXX")
cp -a -- "$CANDIDATE/." "$STAGE/"
[[ $(sha256sum "$STAGE/receipt.json" | cut -d' ' -f1) = "$RECEIPT_SHA" ]] || fail 'Receipt differs from the approved hash'
node "$SOURCE/@boilerplate/tooling/release-image.mjs" verify "$STAGE"
if [[ -n ${BP_DEPLOY_LOG:-} ]]
then
    LOG=$BP_DEPLOY_LOG
else
    LOG=$(mktemp "$SOURCE/runtime/log/$LABEL-release-XXXXXXXX.log")
    export BP_DEPLOY_LOG=$LOG
fi
BP_DEPLOY_LOG_TEE=1
exec > >(tee -a "$LOG") 2>&1
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=15)
# Before the first call that creates anything on the host. A plain command, so ssh's own status and line are reported.
GATE="set -Eeuo pipefail
$(declare -f bp_service_gate)
bp_service_gate \"\$@\""
"${SSH[@]}" "codepad@$HOST" bash -s -- "$PROJECT" <<< "$GATE" > "$STAGE/unit-mode"
MODE=$(cat "$STAGE/unit-mode")
rm -f -- "$STAGE/unit-mode"
[[ $MODE = production || $MODE = development ]] || fail "the mode of project.service on $HOST reads '$MODE'"
[[ $START = 1 || $MODE = development ]] || fail "--no-start is for development-mode instances only; '$ENVIRONMENT' ($HOST) runs in production mode"
# An application can prepare production assets before the upload. A pinned candidate must keep its approved hash.
if [[ $MODE = production && -f tooling/prepare-production.sh ]]
then
    if [[ $preparation = build ]]
    then
        prebuild_start=$SECONDS
        bp_deploy_run_logged "frontend prebuild" bash tooling/prepare-production.sh "$STAGE" "$preparation"
        bp_deploy_is_verbose || bp_deploy_stamp "frontend prebuild complete ($(bp_deploy_duration $((SECONDS - prebuild_start))))"
        RECEIPT_SHA=$(sha256sum "$STAGE/receipt.json" | cut -d' ' -f1)
    else
        bash tooling/prepare-production.sh "$STAGE" "$preparation"
    fi
fi
REMOTE_CANDIDATE="$PROJECT/runtime/releases/$RECEIPT_SHA"
echo "Deploying receipt $RECEIPT_SHA to $HOST. Log: $LOG"
# Only a full production release builds the manual (@system-modules/documentation/module.md, "Manual"): this argument is
# the one signal, passed to the remote step below. Restarts, quick deploys and stage releases never set it.
BUILD_MANUAL=0
[[ $MODE != production ]] || BUILD_MANUAL=1
# Upload only into an operation-owned candidate directory, before stopping services.
# A receipt that already carries a deployed marker is the image the host runs (or
# ran): an unchanged working tree snapshots to the same hash, so refuse plainly.
if "${SSH[@]}" "codepad@$HOST" "test -e '$REMOTE_CANDIDATE/deployed'"
then
    fail "Receipt $RECEIPT_SHA is already deployed on $HOST ($REMOTE_CANDIDATE/deployed exists); nothing changed since that release"
fi
"${SSH[@]}" "codepad@$HOST" "mkdir -p '$REMOTE_CANDIDATE'"
rsync -rlpt --delete -- "$STAGE/" "codepad@$HOST:$REMOTE_CANDIDATE/"
{ declare -f bp_service_gate; cat; } <<'REMOTE' | "${SSH[@]}" "root@$HOST" bash -s -- "$PROJECT" "$REMOTE_CANDIDATE" "$RECEIPT_SHA" "$INSTALL" "$START" "$KEEP_BACKUPS" "$INSTANCES_WAIT" "$DESTROY_INSTANCES" "$BUILD_MANUAL" "$MODE"
set -Eeuo pipefail
# BEGIN remote failure reporting
reported=''
NL=$'\n'
remote_fail()
{
    reported=1
    echo "Remote deployment failed at remote script line ${BASH_LINENO[0]}: $*" >&2
    exit 1
}
trap 'status=$?; reported=1; echo "Remote deployment failed at remote script line $LINENO: ${BASH_COMMAND%%$NL*} (exit $status)" >&2' ERR
trap 'status=$?; ((status == 0)) || [[ -n $reported ]] || echo "Remote deployment failed (exit $status) with no recorded step" >&2' EXIT
# END remote failure reporting
project_dir=$1
candidate=$2
receipt_sha=$3
install=$4
start=$5
keep_backups=$6
instances_wait=$7
destroy_instances=$8
build_manual=$9
mode=${10}
manual=skipped
cd "$project_dir"
exec 9>/run/lock/boilerplate-release.lock
# On a stage host a dynamic instance's create holds this lock shared for the seconds it copies from the base
# (stage-instance-create.sh): wait for it. Anywhere else only another deployment can hold it, and that refuses at once.
flock -n 9 || { [[ -d /srv/stage-instances ]] && flock -w 60 9; } || remote_fail 'Another host deployment is active'
bp_service_gate "$project_dir" "$mode" > /dev/null || remote_fail 'project.service is not the one the deployment started from (see above); nothing was stopped or changed'
[[ $(systemctl show project.service -p User --value) = codepad ]]
[[ $(sha256sum "$candidate/receipt.json" | cut -d' ' -f1) = "$receipt_sha" ]]
node "$candidate/image/@boilerplate/tooling/release-image.mjs" verify "$candidate"
for directory in config secrets runtime datastore
do
    [[ ! -L $directory ]] || remote_fail "Unexpected state symlink: $directory"
done
mapfile -t roots < <(node "$candidate/image/@boilerplate/tooling/release-image.mjs" roots "$candidate/receipt.json")
source "$candidate/image/@boilerplate/tooling/release-roots.sh"
for name in "${roots[@]}"
do
    bp_root_check "$name" || remote_fail "unsafe deployment root: $name"
done
# Candidate-owned read-only compatibility checks run under the host deployment lock,
# while the predecessor is still serving. Refusal must precede the first stop.
preflight=$(node "$candidate/image/@boilerplate/tooling/release-image.mjs" pre-deploy-check "$candidate/image/deployment-scope.json")
if [[ -n $preflight ]]
then
    runuser -u codepad -- bash "$candidate/image/$preflight" "$project_dir"
fi
# An enabled database backup whose target is unusable would stop the new code at its
# boot gate (its no-restart stop, code 83): refuse now, while the predecessor still serves.
backup_guard="$candidate/image/@database-modules/database-backup/release-guard.mjs"
if [[ -f $backup_guard ]]
then
    guard_node=$(systemctl show project.service -p Environment --value | tr ' ' '\n' | sed -n 's/^NODE_BIN=//p') || guard_node=
    runuser -u codepad -- "${guard_node:-/usr/bin/node}" "$backup_guard" "$project_dir" \
        || remote_fail "database-backup release guard refused; fix the cause above (module.md, Rollout) and redeploy"
fi
# The newest complete cold backup, which the new one shares unchanged files with (below). Pitfall: the lookup fails
# when the last runtime/releases/backup-*/complete match is no regular file, so a host without any complete backup
# (an application's first release included) cannot take a full release. Refused here, while the predecessor serves.
previous_backup=$(for marker in runtime/releases/backup-*/complete; do [[ -f $marker ]] && printf '%s\t%s\n' "$(stat -c %Y "$marker")" "$project_dir/$(dirname "$marker")"; done | sort -rn -k1,1 | head -n 1 | cut -f2-) \
    || remote_fail "no complete cold backup: the last match of $project_dir/runtime/releases/backup-*/complete is no regular file, or nothing matches; the candidate is uploaded, the service was not stopped"
# Dynamic stage instances run on this instance's node_modules, which the install below can replace:
# wait for them, or refuse, while the predecessor still serves. Nothing happens on a host without instances.
source "$candidate/image/@boilerplate/tooling/stage-deploy-guard.sh"
bp_stage_drain "$candidate/image/@boilerplate/tooling" "$instances_wait" "$destroy_instances" \
    || remote_fail 'dynamic stage instances are in use (listed above); nothing was stopped or changed'
# The unit owns MongoDB in its cgroup. A completed stop is the cold-backup boundary.
systemctl stop project.service
# The shell launcher exits 143 on SIGTERM; a unit rendered without SuccessExitStatus=143
# retains a failed result even though the stop completed. Prove quiescence, not a result label.
source "$candidate/image/@boilerplate/tooling/verify-restart.sh"
bp_service_quiescent "$(systemctl show project.service -p ActiveState --value)" \
    "$(systemctl show project.service -p MainPID --value)" \
    "$(systemctl show project.service -p ControlGroup --value)" \
    "$(systemctl show project.service -p Job --value)"
# Unchanged files are hard links into the previous COMPLETE backup (the XFS
# deployment mounts have no reflink support, so plain copies duplicated ~20 GB of
# document files per deploy). Rollback copies out of a backup and never writes
# into one, so the shared inodes are never modified.
backup_tool="$candidate/image/@boilerplate/tooling/release-backup.sh"
backup=$(runuser -u codepad -- mktemp -d "$project_dir/runtime/releases/backup-XXXXXXXX")
runuser -u codepad -- mkdir "$backup/code" "$backup/state"
if [[ -n $previous_backup ]]
then
    echo "Sharing unchanged files with $previous_backup"
fi
# The "code backup" and "code placement" blocks run as written against fixture trees in test-release-frontend.mjs
# (runuser stubbed): keep them self-contained, reading only roots, candidate, backup, backup_tool and previous_backup.
# BEGIN code backup
for name in "${roots[@]}"
do
    if [[ -e $name ]]
    then
        parent=$(bp_root_parent "$name")
        runuser -u codepad -- mkdir -p "$backup/code/$parent"
        runuser -u codepad -- bash "$backup_tool" copy "$name" "$backup/code/$parent" "${previous_backup:+$previous_backup/code/$parent}"
    else
        printf '%s\n' "$name" | runuser -u codepad -- tee -a "$backup/absent-roots.txt" >/dev/null
    fi
done
# END code backup
for name in datastore config secrets .env
do
    [[ ! -e $name ]] || runuser -u codepad -- bash "$backup_tool" copy "$name" "$backup/state" "${previous_backup:+$previous_backup/state}"
done
runuser -u codepad -- mkdir "$backup/state/runtime"
for name in index vue cert mongodb
do
    [[ ! -e runtime/$name && ! -L runtime/$name ]] || runuser -u codepad -- bash "$backup_tool" copy "runtime/$name" "$backup/state/runtime" "${previous_backup:+$previous_backup/state/runtime}"
done
runuser -u codepad -- cp -- "$candidate/receipt.json" "$backup/candidate-receipt.json"
# Record the predecessor receipt when it exists; the first reconciliation
# still has its complete original code snapshot for rollback.
if [[ -f runtime/releases/current-receipt.json ]]
then
    runuser -u codepad -- cp runtime/releases/current-receipt.json "$backup/previous-receipt.json"
fi
runuser -u codepad -- touch "$backup/complete"
echo "Cold backup complete: $backup"
# Retention: the new backup is complete, so older ones beyond the newest
# $keep_backups (and incomplete leftovers) can go. Rollback is only to a retained backup.
runuser -u codepad -- bash "$backup_tool" prune "$project_dir/runtime/releases" "$keep_backups" "$backup"
# The backups retain dependencies; only committed code is replaced here.
# BEGIN code placement
for name in "${roots[@]}"
do
    if [[ -d $candidate/image/$name ]]
    then
        runuser -u codepad -- mkdir -p "$name"
        mapfile -t artifact_filters < <(node "$candidate/image/@boilerplate/tooling/release-image.mjs" excludes "$candidate/receipt.json" "$name")
        runuser -u codepad -- rsync -rlpt --delete-delay --exclude=node_modules/ "${artifact_filters[@]}" -- "$candidate/image/$name/" "$name/"
    else
        runuser -u codepad -- mkdir -p "$(bp_root_parent "$name")"
        runuser -u codepad -- cp -p -- "$candidate/image/$name" "$name"
    fi
done
# END code placement
runuser -u codepad -- node @boilerplate/tooling/release-image.mjs verify-deployed "$candidate" "$project_dir"
# System packages the modules declare, as install.sh installs them: root, from the
# project root, before dependencies. Only new or changed dnf.sh scripts run, compared
# with the deployed receipt (every one when there is none). They are idempotent and
# touch no application service; this one stays stopped, so a failure leaves it
# stopped beside the complete backup. stdin is this script and must not be read.
# Each dnf.sh must exit non-zero when an install fails (operator-script-check case 22).
# BEGIN system packages
# A command substitution, not <(...): an unreadable previous receipt must fail here.
package_list=$(node "$candidate/image/@boilerplate/tooling/release-image.mjs" system-packages "$candidate" runtime/releases/current-receipt.json)
package_scripts=()
[[ -z $package_list ]] || mapfile -t package_scripts <<< "$package_list"
echo "System packages: ${#package_scripts[@]} new or changed module dnf.sh script(s)"
for script in "${package_scripts[@]}"
do
    echo "System packages: $script"
    user=codepad workingDirectory="$project_dir" bash "$project_dir/$script" < /dev/null \
        || remote_fail "System packages failed: $script. The service stays stopped; fix and redeploy, or restore $backup with rollback-release.sh"
done
# END system packages
node_bin=$(runuser -u codepad -- bash -c 'source "$HOME/.nvm/nvm.sh"; nvm which "$(cat "$1/@boilerplate/node-version")"' bash "$project_dir")
if [[ $install = 1 ]]
then
    runuser -u codepad -- env NODE_BIN="$node_bin" bash @boilerplate/tooling/dependencies.sh install --reuse --quiet
fi
runuser -u codepad -- env NODE_BIN="$node_bin" bash @boilerplate/tooling/dependencies.sh verify --quiet
# Everything is installed from this release's manifests now: a pipeline run's dependency sync is over.
bp_stage_sync_clear "$project_dir"
# The unit is code too (core/service-control.mjs renders it): re-provision it from the code just
# placed, with the instance's own arguments and the pinned Node, while the service is still stopped.
# A failure leaves it stopped beside the complete backup, like the system packages above.
source @boilerplate/tooling/service-control-sync.sh
bp_service_reprovision "$project_dir" "$node_bin" < /dev/null \
    || remote_fail "Service-control re-provisioning failed. The service stays stopped; fix and redeploy, or restore $backup with rollback-release.sh"
printf '%s\n' "$backup" | runuser -u codepad -- tee "$candidate/backup-path.txt" >/dev/null
runuser -u codepad -- touch "$candidate/deployed"
runuser -u codepad -- cp "$candidate/receipt.json" runtime/releases/current-receipt.json
# The cold backup contains the previous index. The builder verifies or replaces each live output independently.
if [[ $start = 1 ]]
then
    # The stopped run's log holds that run's builder line, so only a new run log counts below.
    previous_log=$(readlink -f project.log || true)
    systemctl start project.service
    export NODE_BIN="$node_bin"
    export PATH="$(dirname "$node_bin"):$PATH"
    # Production waits for the builder BEFORE readiness. The build-owning service threads (dependency "builder" in
    # their threads.mjs) start only after the builder task completes, so a readiness wait placed first expires on
    # every build longer than its own budget while the deployment is healthy.
    if [[ $mode = production ]]
    then
        deadline=$((SECONDS + 600))
        next_probe=0
        until run_log=$(readlink -f project.log) && [[ $run_log != "$previous_log" ]] && grep -Fq '# builder [task] completed' "$run_log" 2> /dev/null
        do
            systemctl is-active --quiet project.service
            # ready.sh exit 3: the starter gave up on a required thread, which no wait repairs. Probed every 30 s
            # only: a probe starts one CLI process per thread, beside a build that needs the processors.
            if (( SECONDS >= next_probe ))
            then
                probe=0
                bash @boilerplate/tooling/ready.sh > /dev/null 2>&1 || probe=$?
                (( probe != 3 )) || remote_fail "The starter gave up on a required thread; see bash @boilerplate/tooling/ready.sh"
                next_probe=$((SECONDS + 30))
            fi
            if (( SECONDS >= deadline ))
            then
                remote_fail "Production builder did not complete: $run_log"
            fi
            sleep 2
        done
    fi
    bash @boilerplate/tooling/ready.sh --wait 300
    # The manual, once per full production release and as its very last step (after the forced builder completed and
    # the final readiness check): the worker's build-manual command writes every language into
    # runtime/application-documentation/manual/ through a temporary file and a rename. A failure is reported here and
    # leaves the previous manual in place; the deployed release stands, so nothing is rolled back or stopped.
    if [[ $build_manual = 1 ]]
    then
        echo "Building the manual"
        if runuser -u codepad -- env NODE_BIN="$node_bin" PATH="$PATH" bash @boilerplate/tooling/cli.sh build-manual < /dev/null
        then
            manual=built
        else
            manual=failed
            echo "Manual build FAILED (output above). The deployment itself succeeded and keeps running; the previously stored manual, if any, is still served." >&2
        fi
    fi
fi
echo "Deployment complete: $candidate; backup: $backup; start=$start; manual=$manual"
REMOTE
