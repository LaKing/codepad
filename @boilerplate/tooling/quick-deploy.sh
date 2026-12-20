#!/bin/bash
# Quick deploy: sync the working-tree code to a deployment and restart what loads it, without the release ceremony.
# Called by application wrappers: <source> <deployment> [--plan]
#
# Same snapshot and receipt as deploy-release.sh (release-image.mjs prepare --worktree),
# so verify.sh, the "already deployed" refusal and the next full release all see an
# honest current-receipt.json. What it leaves out, and why that is safe only here:
#   - no cold backup and no stop: replaced and deleted code files go to
#     runtime/releases/quick-*/ (rsync --backup-dir), data is never touched;
#   - no npm/dnf installs: release-image.mjs quick-blockers refuses any change to
#     package manifests, npm.sh, dnf.sh, the Node pin or the deployed root set; a carried
#     frontend manifest the deployed receipt does not list yet is adopted instead when the
#     host already holds the same bytes (release-quick.mjs, checked on the host under the lock);
#   - no unit writes: service-control-sync.sh bp_service_drift refuses a candidate that renders
#     service-control files other than the installed ones (the full release re-provisions them);
#   - no forced rebuild: runtime/index stays, so the builder reuses every Vite build
#     whose fingerprint is unchanged and rebuilds only the apps whose sources changed.
# Copied and activated are two states: after the verified sync the candidate receipt is
# runtime/releases/activation-pending.json, and only a successful restart (see below) and
# readiness rename it onto current-receipt.json. A failure renames it to activation-failed.json with
# the step's exit status appended, and exits 75. Neither name matches what deploy-release.sh or
# rollback-release.sh read, so a full release and a rollback ignore both.
# Everything runs as codepad: ./restart.sh goes through the service-control socket, no root.
# <deployment> is a name in the application's deployments.txt (deployment-target.sh). Production or development is the
# NODE_ENV in the Environment of the project.service that runs in the resolved root (bp_service_gate), read before
# anything is created on the host and again under the host lock. A mode set through an EnvironmentFile, or a drop-in using one, is not resolved.
# Before its first mutation it prints a plan (quick-plan.sh): the change set against the host's receipt, the threads the
# reload planner names, the mixed-version rollout of the RPC, IPC and channel contracts it touches (contract-plan.mjs),
# and in the last line what this deploy restarts. --plan prints it and exits without writing anything.
#   noop    no running thread has changed code to load: nothing restarts;
#   scoped  reload.sh --waves restarts the named threads in contract order, the builder before the threads it serves;
#   full    ./restart.sh, then the (production) builder wait. Also the answer to every doubt: no plan, a plan that is
#           stale under the host lock, host files that differ from the activated receipt, a failed scoped reload.
# Each branch ends in ready.sh. A contract refusal blocks; the contract gate decides it from the snapshot, before the upload.
set -Eeuo pipefail
# It can fire before deploy-output.sh is sourced, so the log helper may not exist yet.
trap 'err_line="Quick deploy failed at line $LINENO (exit $?). Code backup, if made, is under runtime/releases/quick-*."; echo "$err_line" >&2; ! declare -F bp_deploy_log_append > /dev/null || bp_deploy_log_append "$err_line"' ERR
# Each phase prints a wall-clock stamp, so a slow deploy shows where the time went.
stamp()
{
    bp_deploy_stamp "$@"
}
fail()
{
    bp_deploy_warn "Quick deploy refused: $*"
    exit 1
}
[[ $# -ge 2 ]] || { echo 'Quick deploy refused: usage: quick-deploy.sh <source> <deployment> [--plan] [--verbose|-v]' >&2; exit 1; }
SOURCE=$(cd -- "$1" && pwd -P)
ENVIRONMENT=$2
shift 2
ORIG_ARGS=("$@")
PLAN_ONLY=
while [[ $# -gt 0 ]]
do
    case "$1" in
        --plan) PLAN_ONLY=--plan ;;
        --verbose|-v) export BP_DEPLOY_VERBOSE=1 ;;
        *) echo "Quick deploy refused: usage: quick-deploy.sh <source> <deployment> [--plan] [--verbose|-v]" >&2; exit 1 ;;
    esac
    shift
done
cd -- "$SOURCE"
# An operator in a root shell hands off like deploy-release.sh: the SSH keys, the
# checkout and the remote steps all belong to codepad.
if [[ $EUID -eq 0 ]]
then
    exec runuser -u codepad -- bash "$SOURCE/@boilerplate/tooling/quick-deploy.sh" "$SOURCE" "$ENVIRONMENT" "${ORIG_ARGS[@]}"
fi
[[ $(id -un) = codepad ]] || { echo 'Quick deploy refused: run as codepad or root' >&2; exit 1; }
source "$SOURCE/@boilerplate/tooling/deploy-output.sh"
source "$SOURCE/@boilerplate/tooling/deployment-target.sh"
source "$SOURCE/@boilerplate/tooling/service-control-sync.sh"
source "$SOURCE/@boilerplate/tooling/quick-plan.sh"
resolve_deploy_target "$ENVIRONMENT"
# Local file names only, so two names of one deployment share its lock; every destination uses HOST as declared.
LABEL=${HOST%%.*}
LABEL=${LABEL,,}
# How the refusals below name the full release: the application's own wrapper for this host when it has one.
printf -v FULL_RELEASE 'bash @boilerplate/tooling/deploy-release.sh . %q' "$ENVIRONMENT"
[[ ! -f deploy-$HOST.sh ]] || FULL_RELEASE="./deploy-$HOST.sh"
# A wrapper with an automatic default can name its explicit installer for refusal messages.
if [[ ${BP_INSTALL_MODE:-} == normal && -f deploy-$HOST.sh ]]; then FULL_RELEASE+=" normal"; fi
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=15 "codepad@$HOST")
FRAMEWORK=$(cd -- "$(dirname -- "$(readlink -f "$SOURCE/@boilerplate")")" && pwd -P)
export BP_QUICK_CACHE="$SOURCE/runtime/temporary/quick-contracts.bin"
# Reads only, locally and on the host; never refuses and never fails the deploy.
quick_plan_advise
[[ -z $PLAN_ONLY ]] || exit 0
mkdir -p runtime/temporary
bp_deploy_log_init "$SOURCE" "$LABEL" quick
[[ -z ${BP_DEPLOY_LOG_OWNER:-} ]] || bp_deploy_say "log: $BP_DEPLOY_LOG"
bp_deploy_log_append "$PLAN_TEXT"
# The same local lock as deploy-release.sh: a quick and a full deploy never overlap.
exec 9>"runtime/temporary/$LABEL.lock"
flock -n 9 || fail 'another deployment owns the lock'
CANDIDATE=$(mktemp -d "$SOURCE/runtime/temporary/quick-$LABEL.XXXXXXXX")
trap 'rm -rf -- "$CANDIDATE"' EXIT
rmdir -- "$CANDIDATE"
stamp "snapshot of the working trees"
bp_deploy_log_errors node @boilerplate/tooling/release-image.mjs prepare --worktree --framework "$FRAMEWORK" --application "$SOURCE" --output "$CANDIDATE" > /dev/null
RECEIPT_SHA=$(sha256sum "$CANDIDATE/receipt.json" | cut -d' ' -f1)
[[ -z $PLAN_RECEIPT_SHA || $PLAN_RECEIPT_SHA = "$RECEIPT_SHA" ]] || quick_plan_stale "candidate receipt ${PLAN_RECEIPT_SHA:0:12} at plan time, ${RECEIPT_SHA:0:12} imaged"
# Before the first call that creates anything on the host. A plain command, so ssh's own status and line are reported.
GATE="set -Eeuo pipefail
$(declare -f bp_service_gate)
bp_service_gate \"\$@\""
bp_deploy_log_errors "${SSH[@]}" bash -s -- "$PROJECT" <<< "$GATE" > "$CANDIDATE/unit-mode"
MODE=$(cat "$CANDIDATE/unit-mode")
rm -f -- "$CANDIDATE/unit-mode"
[[ $MODE = production || $MODE = development ]] || fail "the mode of project.service on $HOST reads '$MODE'"
"${SSH[@]}" "cat '$PROJECT/runtime/releases/current-receipt.json'" > "$CANDIDATE/deployed-receipt.json" 2> /dev/null || rm -f -- "$CANDIDATE/deployed-receipt.json"
mapfile -t blockers < <(node @boilerplate/tooling/release-image.mjs quick-blockers "$CANDIDATE" "$CANDIDATE/deployed-receipt.json")
if [[ ${#blockers[@]} -gt 0 ]]
then
    bp_deploy_warn "$(printf '  %s\n' "${blockers[@]}")"
    fail "this change needs the full release: $FULL_RELEASE"
fi
# The one blocking part of the plan: a contract that no restart order can satisfy (contract-plan.mjs gate, read from the
# shipped image, so the decision does not depend on the plan or on the host's thread registry). It has the
# planning steps' time limit (quick_plan_timeout); a timeout (exit 124, or 137 after the kill) is a gate that did not run.
# Exit 3: a database definition may have changed, so the gate reads the live formats once (quick_plan_formats, read-only)
# and runs again with them; unreadable formats are then a refusal (@boilerplate/documentation/format-contracts.md).
deployed=missing
[[ ! -f $CANDIDATE/deployed-receipt.json ]] || deployed=$CANDIDATE/deployed-receipt.json
gate_rc=0
gate_limit=$(quick_plan_timeout)
gate_out=$(timeout --kill-after=5 "$gate_limit" node --expose-internals @boilerplate/tooling/contract-plan.mjs gate --image "$CANDIDATE/image" --candidate "$CANDIDATE/receipt.json" --deployed "$deployed" 2>&1) || gate_rc=$?
if [[ $gate_rc -eq 3 ]]
then
    bp_deploy_detail "$gate_out"
    bp_deploy_is_verbose || stamp "reading live database formats"
    quick_plan_formats "$gate_limit"
    gate_rc=0
    gate_out=$(timeout --kill-after=5 "$gate_limit" node --expose-internals @boilerplate/tooling/contract-plan.mjs gate --image "$CANDIDATE/image" --candidate "$CANDIDATE/receipt.json" --deployed "$deployed" --formats "$FORMAT_EVIDENCE" 2>&1) || gate_rc=$?
    rm -f -- "$FORMAT_EVIDENCE"
fi
if [[ $gate_rc -eq 1 ]] && grep -q '^contract refusal: db:' <<< "$gate_out"
then
    bp_deploy_warn "$(sed 's/^/  /' <<< "$gate_out")"
    fail "a database format refusal stops the quick deploy: first migrate the stored records or release a compatibility sequence (the lines above name both), then use the full release: $FULL_RELEASE"
elif [[ $gate_rc -eq 1 ]]
then
    bp_deploy_warn "$(sed 's/^/  /' <<< "$gate_out")"
    fail "a contract refusal stops the quick deploy; use the full release: $FULL_RELEASE"
elif [[ $gate_rc -eq 124 || $gate_rc -eq 137 ]]
then
    fail "contract gate did not run: timed out after ${gate_limit}s (exit $gate_rc). Use the full release: $FULL_RELEASE"
elif [[ $gate_rc -ne 0 ]]
then
    fail "contract gate did not run: ${gate_out:-no output} (exit $gate_rc). Use the full release: $FULL_RELEASE"
fi
CHANGED=$(node @boilerplate/tooling/release-image.mjs changed-count "$CANDIDATE/receipt.json" "$CANDIDATE/deployed-receipt.json")
basis=
if [[ -f $CANDIDATE/deployed-receipt.json ]]
then
    basis=$(sha256sum "$CANDIDATE/deployed-receipt.json" | cut -c1-64)
fi
rm -f -- "$CANDIDATE/deployed-receipt.json"
if [[ $CHANGED -eq 0 ]]
then
    # A failed activation leaves the host's code ahead of its receipt: an equal receipt then does not mean nothing to do.
    # The locked guard's own test (-e or -L): a dangling link there goes on to the host's refusal that names it.
    r=$PROJECT/runtime/releases
    bp_deploy_log_errors "${SSH[@]}" "test -e '$r/activation-failed.json' || test -L '$r/activation-failed.json' || test -e '$r/activation-pending.json' || test -L '$r/activation-pending.json'" ||
        fail "nothing changed since the deployed receipt on $HOST"
    stamp "receipt unchanged, but $HOST holds code an earlier quick deploy did not activate: deploying again"
fi
if [[ $MODE = production && -f tooling/prepare-production.sh ]]
then
    quick_plan_baseline=$PLAN_BASELINE quick_plan_branch "$PLAN_TEXT"
    preparation=check
    if [[ $quick_branch = full || ${quick_waves//;/,} =~ (^|,)builder(,|$) ]]
    then
        preparation=build
    fi
    if [[ $preparation = build ]]
    then
        prebuild_start=$SECONDS
        bp_deploy_run_logged "frontend prebuild" bash tooling/prepare-production.sh "$CANDIDATE" "$preparation"
        bp_deploy_is_verbose || stamp "frontend prebuild complete ($(bp_deploy_duration $((SECONDS - prebuild_start))))"
    else
        bp_deploy_log_errors bash tooling/prepare-production.sh "$CANDIDATE" "$preparation"
    fi
    RECEIPT_SHA=$(sha256sum "$CANDIDATE/receipt.json" | cut -d' ' -f1)
fi
REMOTE_CANDIDATE="$PROJECT/runtime/releases/$RECEIPT_SHA"
stamp "upload to $HOST: $CHANGED changed file(s), receipt $RECEIPT_SHA"
# Reuse identical bytes from the last release without sharing inodes.
copy=()
available=$(bp_deploy_log_errors "${SSH[@]}" "mkdir -p '$REMOTE_CANDIDATE' && { if test -d '$PROJECT/runtime/releases/$basis/image'; then echo yes; fi; }")
if [[ -n $basis && $basis != "$RECEIPT_SHA" && $available = yes ]]
then
    copy=(--copy-dest="../$basis")
fi
# Before the host lock: an earlier activation's deployed marker is history deploy-release.sh relies on, never deleted here.
# The plan an earlier accepted attempt stored there stays too.
bp_deploy_log_errors rsync -rlptc "${copy[@]}" --delete --exclude=/deployed --exclude=/quick-plan.txt -- "$CANDIDATE/" "codepad@$HOST:$REMOTE_CANDIDATE/"
# ssh hands the remote shell one line: the hint is the one argument that holds spaces.
printf -v HINT %q "$FULL_RELEASE"
# Exit 75 is the host's own one-line report of a copied but not activated candidate; it passes through as it is.
# The host's own activation-record refusal prints its line and then the marker line `quick-deploy-refused <sha>` on
# stdout; this filter drops the marker and remembers it, so the generic line below is not added. The exit status is
# never remapped. lastpipe runs the filter in this shell (no job control in a script), so `refused` survives it.
refused=
strip_refusal()
{
    local line
    while IFS= read -r line || [[ -n $line ]]
    do
        if [[ $line = "quick-deploy-refused $RECEIPT_SHA" ]]
        then
            refused=1
            continue
        fi
        bp_deploy_log_append "$line"
        if bp_deploy_is_verbose
        then
            printf '%s\n' "$line"
            continue
        fi
        case "$line" in
            'Verified candidate: '*|'Deployed contents match receipt: '*|'database-backup release guard OK: '*)
                continue ;;
            '['??:??:??'] restart full: '*)
                if (( ${#line} > 200 ))
                then
                    printf '%s\n' "${line%% restart full: *} restart full (see plan above; full details in log)"
                    continue
                fi ;;
        esac
        printf '%s\n' "$line"
    done
}
shopt -s lastpipe
rc=0
PLAN_B64=$(printf '%s\n' "$PLAN_TEXT" | base64 -w0)
{
    declare -f bp_service_gate bp_quick_baseline quick_plan_store quick_plan_branch quick_plan_manual
    printf 'quick_plan_baseline=%q\nquick_plan_b64=%q\n' "$PLAN_BASELINE" "$PLAN_B64"
    cat
} <<'REMOTE' | bp_deploy_log_errors "${SSH[@]}" bash -s -- "$PROJECT" "$REMOTE_CANDIDATE" "$RECEIPT_SHA" "$MODE" "$HINT" | strip_refusal || rc=$?
set -Eeuo pipefail
trap 'echo "Remote quick deploy failed at line $LINENO (exit $?)" >&2' ERR
project_dir=$1
candidate=$2
receipt_sha=$3
mode=$4
full_release=$5
cd "$project_dir"
stamp()
{
    echo "[$(date +%T)] $*"
}
pending=runtime/releases/activation-pending.json
pending_tmp=runtime/releases/.activation-pending.tmp
failed=runtime/releases/activation-failed.json
# A receipt path is renamed or written only when it is its own single inode: a symlink or a hard link to
# current-receipt.json would carry the write or the rename onto the activated receipt.
receipt_file_ok()
{
    [[ -f $1 && ! -L $1 && ! $1 -ef runtime/releases/current-receipt.json ]] && [[ $(stat -c %h -- "$1" 2> /dev/null || true) = 1 ]]
}
# Ends one of this script's own activation-record refusals, whose one line is already printed: the marker line on stdout
# tells the local side to add no generic failure line. Any other remote status, a preDeployCheck's too, carries no marker.
refused()
{
    echo "quick-deploy-refused $receipt_sha"
    exit 1
}
# The pending receipt is its own single inode and holds exactly this attempt's receipt bytes.
pending_is_candidate()
{
    receipt_file_ok "$pending" && [[ $( { sha256sum < "$pending" | cut -c1-64; } 2> /dev/null || true) = "$receipt_sha" ]]
}
# Restart, readiness or the builder failed after the sync. The pending receipt becomes the failed-activation record by
# one rename (never removed first, so a failed rename keeps it), and only then gets its status line.
activation_failed()
{
    local step=$1 status=$2 detail=${3-} kept nl=
    trap - ERR
    set +e
    if pending_is_candidate && mv -T "$pending" "$failed" 2> /dev/null
    then
        kept="candidate receipt kept in $failed"
        [[ -z $(tail -c 1 "$failed" 2> /dev/null) ]] || nl=$'\n'
        { printf '%sstatus=%s:%s candidate=%s%s\n' "$nl" "$step" "$status" "$receipt_sha" "${detail:+ $detail}" >> "$failed"; } 2> /dev/null || kept+=", status line could not be appended"
    else
        kept="pending receipt missing, not a single-link regular file, not this attempt's, or not renamed; $pending left as it is, the copied receipt is runtime/releases/$receipt_sha/receipt.json"
    fi
    echo "Quick deploy: code copied to ${HOSTNAME-the host}, activation failed ($step exit $status${detail:+: $detail}); current-receipt.json unchanged, $kept" >&2
    exit 75
}
stamp "verify and sync on the host"
# Shares the host lock with deploy-release.sh (which holds it as root). Opened for
# reading, because the file may be root's and flock does not need write access.
lock=/run/lock/boilerplate-release.lock
[[ -e $lock ]] || : > "$lock"
exec 9< "$lock"
# On a stage host a dynamic instance's create holds this lock shared for the seconds it copies from the base
# (stage-instance-create.sh): wait for it. Running instances are not waited for: nothing synced here is theirs
# (stage-deploy-guard.sh says why). Anywhere else only another deployment can hold it, and that refuses at once.
flock -n 9 || { [[ -d /srv/stage-instances ]] && flock -w 60 9; } || { echo 'Another host deployment is active' >&2; exit 1; }
bp_service_gate "$project_dir" "$mode" > /dev/null || { echo 'project.service is not the one the deployment started from (see above); nothing was synced' >&2; exit 1; }
[[ $(sha256sum "$candidate/receipt.json" | cut -d' ' -f1) = "$receipt_sha" ]]
node "$candidate/image/@boilerplate/tooling/release-image.mjs" verify "$candidate"
mapfile -t roots < <(node "$candidate/image/@boilerplate/tooling/release-image.mjs" roots "$candidate/receipt.json")
source "$candidate/image/@boilerplate/tooling/release-roots.sh"
for name in "${roots[@]}"
do
    bp_root_check "$name" || exit 1
done
# Runs as written against fixture trees in test-release-adoption.mjs: reads only candidate and project_dir.
# BEGIN quick adoption
# Under the lock and before any write: the host's own receipt and the host's bytes decide. A carried frontend manifest
# the receipt does not list is adopted only when the host already holds the candidate's bytes; the sync never writes it.
adoption=$(node "$candidate/image/@boilerplate/tooling/release-image.mjs" quick-adopt "$candidate" runtime/releases/current-receipt.json "$project_dir") || { echo 'Quick deploy refused (see above)' >&2; exit 1; }
mapfile -t adopted < <(printf '%s' "$adoption")
for name in "${adopted[@]}"
do
    echo "adopted (identical on the host, not written): $name"
done
# END quick adoption
preflight=$(node "$candidate/image/@boilerplate/tooling/release-image.mjs" pre-deploy-check --unvalidated "$candidate/image/deployment-scope.json")
if [[ -n $preflight ]]
then
    [[ $preflight != /* && $preflight != *..* ]] || { echo "Unsafe preDeployCheck path: $preflight" >&2; exit 1; }
    bash "$candidate/image/$preflight" "$project_dir"
fi
# An enabled database backup whose target is unusable would stop the new code at its
# boot gate (its no-restart stop, code 83): refuse before the sync and the restart.
backup_guard="$candidate/image/@database-modules/database-backup/release-guard.mjs"
if [[ -f $backup_guard ]]
then
    guard_node=$(systemctl show project.service -p Environment --value | tr ' ' '\n' | sed -n 's/^NODE_BIN=//p') || guard_node=
    "${guard_node:-/usr/bin/node}" "$backup_guard" "$project_dir" || { echo 'database-backup release guard refused; fix the cause above and redeploy' >&2; exit 1; }
fi
# The unit is rendered by the code (core/service-control.mjs) but only root installs it, so a candidate
# that renders different service-control files needs the full release, which re-provisions them.
source "$candidate/image/@boilerplate/tooling/service-control-sync.sh"
if ! drift=$(bp_service_drift "$project_dir" "$candidate/image/@boilerplate/tooling")
then
    printf '  %s\n' $drift >&2
    echo "Quick deploy refused: the installed service-control files differ from what this code renders; use the full release ($full_release), which re-provisions them" >&2
    exit 1
fi
# A pipeline run's dependencies may be installed on a stage base ahead of its code (stage-instance.sh sync-deps).
# This sync would put other manifests beside them and the instance would not boot: refuse, unless the image
# brings exactly those manifests (the run was delivered), which ends the sync.
source "$candidate/image/@boilerplate/tooling/stage-deploy-guard.sh"
if ! sync_differs=$(bp_stage_sync_same "$project_dir" "$candidate/image")
then
    printf '  %s\n' $sync_differs >&2
    echo "Quick deploy refused: $(cat runtime/stage-sync/marker runtime/stage-sync/pending 2> /dev/null | sed -n 's/^owner=//p' | head -n 1)'s dependencies are installed (or half installed) on this instance and this code brings other manifests. Revert them first (as root: bash @boilerplate/tooling/stage-instance.sh sync-deps --revert --force), or use the full release, which installs everything again" >&2
    exit 1
fi
# Under the lock, before anything is read or written: the leftover names are checked by file type first, so a FIFO,
# directory or link there is refused without being opened (a read of a FIFO would hold the lock indefinitely).
for f in "$pending" "$failed"
do
    if [[ -e $f || -L $f ]] && ! receipt_file_ok "$f"
    then
        echo "Quick deploy refused: $f is a symlink, a hard link or not a regular file; nothing was synced" >&2
        refused
    fi
done
if [[ -L $pending_tmp ]] || { [[ -e $pending_tmp ]] && [[ ! -f $pending_tmp ]]; }
then
    echo "Quick deploy refused: $pending_tmp is a symlink or not a regular file; nothing was synced" >&2
    refused
fi
# What an earlier quick deploy copied but did not activate; both names passed the guard above.
[[ ! -e $failed ]] || echo "An earlier quick deploy copied code but did not activate it ($(tail -n 1 "$failed" 2> /dev/null || echo unreadable)); $failed is replaced or cleared by this one"
[[ ! -e $pending ]] || echo "An earlier quick deploy left $pending (copied, activation not recorded); this one replaces it"
# The local "nothing changed" decision was read before the lock: an unchanged receipt goes on only while a leftover
# activation is still here to retry, or another deploy that finished meanwhile would be restarted for nothing.
changed=$(node "$candidate/image/@boilerplate/tooling/release-image.mjs" changed-count "$candidate/receipt.json" runtime/releases/current-receipt.json)
if [[ $changed -eq 0 ]] && [[ ! -e $failed && ! -e $pending ]]
then
    echo "Quick deploy refused: nothing changed since the deployed receipt on ${HOSTNAME-the host}, and no failed activation is left to retry" >&2
    refused
fi
# Created only after every refusal above: retention counts quick-* directories, so a refused attempt must leave none.
backup="$project_dir/runtime/releases/quick-$(date +%Y%m%d-%H%M%S)-${receipt_sha:0:12}"
mkdir -p "$backup"
quick_branch=full quick_waves= quick_reason='the plan was not read'
quick_plan_store "$candidate" "$receipt_sha" || true
# A smaller restart trusts that every thread runs the activated receipt's code, so the files must still be that code: a
# hand-edited file or another tool's copy would be replaced by the sync in a thread the plan never named.
if [[ $quick_branch != full ]] && ! drift=$(node "$candidate/image/@boilerplate/tooling/release-image.mjs" verify-current "$project_dir" 2>&1)
then
    quick_branch=full quick_reason="the host's files differ from its activated receipt: ${drift##*$'\n'}"
fi
# Runs as written against fixture trees in test-release-frontend.mjs and test-release-adoption.mjs: reads only roots,
# adopted, candidate and backup.
# BEGIN code sync
for name in "${roots[@]}"
do
    if [[ " ${adopted[*]} " == *" $name "* ]]
    then
        # Adopted: the host's bytes are the candidate's. Only a differing mode is aligned, so verify-deployed agrees.
        [[ $(stat -c %a -- "$name") == "$(stat -c %a -- "$candidate/image/$name")" ]] || chmod --reference="$candidate/image/$name" -- "$name"
    elif [[ -d $candidate/image/$name ]]
    then
        mapfile -t filters < <(node "$candidate/image/@boilerplate/tooling/release-image.mjs" excludes "$candidate/receipt.json" "$name")
        mkdir -p "$name"
        rsync -rlpt --delete-delay --exclude=node_modules/ "${filters[@]}" --backup --backup-dir="$backup/$name" -- "$candidate/image/$name/" "$name/"
    else
        parent=$(bp_root_parent "$name")
        if [[ -e $name ]] && ! cmp -s "$name" "$candidate/image/$name"
        then
            mkdir -p "$backup/$parent"
            cp -p -- "$name" "$backup/$name"
        fi
        mkdir -p "$parent"
        cp -p -- "$candidate/image/$name" "$name"
    fi
done
# END code sync
node @boilerplate/tooling/release-image.mjs verify-deployed "$candidate" "$project_dir"
cp runtime/releases/current-receipt.json "$backup/previous-receipt.json"
printf '%s\n' "$backup" > "$candidate/quick-backup-path.txt"
# The pending receipt exists only once the code is copied and verified. The temp name is removed first, so the cp
# always writes a fresh inode and never one shared with current-receipt.json.
rm -f "$pending_tmp"
cp "$candidate/receipt.json" "$pending_tmp"
mv -T "$pending_tmp" "$pending"
bp_stage_sync_clear "$project_dir"
stamp "code synced; replaced files kept in $backup"
# Keep the five newest quick backups; cold backups are deploy-release.sh's.
ls -1d runtime/releases/quick-* 2> /dev/null | sort | head -n -5 | xargs -r rm -rf --
NODE_BIN=$(bash -c 'source "$HOME/.nvm/nvm.sh"; nvm which "$(cat @boilerplate/node-version)"')
export NODE_BIN PATH="$(dirname "$NODE_BIN"):$PATH"
status=0
# The children read /dev/null: this script itself arrives on bash's stdin. A failed smaller restart may have left
# threads on two versions, so it goes on to the full one, whose result alone decides the activation.
case $quick_branch in
    noop)
        stamp "restart noop: $quick_reason"
        bash @boilerplate/tooling/ready.sh < /dev/null || { quick_branch=full quick_reason="the running service is not ready (ready.sh exit $?)"; }
        ;;
    scoped)
        stamp "restart scoped: $quick_reason"
        bash @boilerplate/tooling/reload.sh --waves "$quick_waves" --timeout 600 < /dev/null || { quick_branch=full quick_reason="the scoped reload failed (reload.sh exit $?)"; }
        ;;
esac
run_log=$(readlink -f project.log || true)
if [[ $quick_branch = full ]]
then
    stamp "restart full: $quick_reason"
    ./restart.sh || status=$?
    (( status == 0 )) || activation_failed restart "$status"
else
    quick_plan_manual
fi
# Production serves what its builder task produced, so finishing means the builder has reused or rebuilt every app in
# the new run. It waits for the builder BEFORE readiness, as deploy-release.sh does: the build-owning service threads
# (dependency "builder" in their threads.mjs) start only after the builder task completes. A scoped reload already
# waited for the builder, in the builder's own wave.
if [[ $mode = production && $quick_branch = full ]]
then
    stamp "waiting for the builder"
    deadline=$((SECONDS + 600))
    next_probe=0
    until [[ $(readlink -f project.log) != "$run_log" ]] && grep -Fq '# builder [task] completed' "$(readlink -f project.log)" 2> /dev/null
    do
        # ready.sh exit 3: the starter gave up on a required thread, which no wait repairs. Probed every 30 s only:
        # a probe starts one CLI process per thread, beside a build that needs the processors.
        if (( SECONDS >= next_probe ))
        then
            probe=0
            bash @boilerplate/tooling/ready.sh > /dev/null 2>&1 || probe=$?
            (( probe != 3 )) || activation_failed ready 3 "the starter gave up on a required thread"
            next_probe=$((SECONDS + 30))
        fi
        (( SECONDS < deadline )) || activation_failed builder 1 "production builder did not complete: $(readlink -f project.log)"
        sleep 2
    done
fi
# Successful noop and scoped branches already proved readiness.
if [[ $quick_branch = full ]]
then
    stamp "waiting for readiness"
    bash @boilerplate/tooling/ready.sh --wait 300 || status=$?
    (( status == 0 )) || activation_failed ready "$status"
fi
stamp "ready"
# Activated. Only a single-inode pending receipt holding exactly this attempt's bytes becomes current-receipt.json, by
# one rename; anything else is reported and renamed nowhere, and the next quick deploy reports what it finds.
if ! pending_is_candidate
then
    echo "Quick deploy: code copied to ${HOSTNAME-the host} and started, activation not recorded (pending receipt missing, not a single-link regular file, or not this attempt's); current-receipt.json unchanged, the copied receipt is runtime/releases/$receipt_sha/receipt.json" >&2
    exit 75
fi
mv -T "$pending" runtime/releases/current-receipt.json 2> /dev/null || { echo "Quick deploy: code copied and started, but current-receipt.json could not be replaced; candidate receipt left in $pending" >&2; exit 75; }
touch "$candidate/deployed"
rm -f "$failed" 2> /dev/null || true
REMOTE
[[ $rc -ne 75 ]] || exit 75
[[ $rc -eq 0 || -z $refused ]] || exit "$rc"
[[ $rc -eq 0 ]] || { bp_deploy_warn "Quick deploy failed on the host (exit $rc). Code backup, if made, is under runtime/releases/quick-*.${BP_DEPLOY_LOG:+ Inspect $BP_DEPLOY_LOG.}"; exit "$rc"; }
stamp "quick deploy complete: $HOST, receipt $RECEIPT_SHA"
