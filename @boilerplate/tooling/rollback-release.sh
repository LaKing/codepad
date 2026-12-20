#!/bin/bash
# Restores the entire cold snapshot of a deployment, including data; post-release writes are lost.
# Run from the application checkout, during an approved maintenance window:
#   rollback-release.sh <source> <deployment> <backup> [--destroy-instances]
# <deployment> is a name in the application's deployments.txt (deployment-target.sh, the same rule as deploy-release.sh);
# <backup> is the exact complete backup path on that host. The part below REMOTE runs there as root over SSH.
set -Eeuo pipefail
trap 'echo "Rollback failed at line $LINENO (exit $?)" >&2' ERR
fail()
{
    echo "Rollback refused: $*" >&2
    exit 1
}
[[ $# -eq 3 || $# -eq 4 && $4 = --destroy-instances ]] || fail 'usage: rollback-release.sh <source> <deployment> <backup> [--destroy-instances]'
SOURCE=$(cd -- "$1" && pwd -P)
ENVIRONMENT=$2
BACKUP=$3
DESTROY=${4:-}
cd -- "$SOURCE"
# An operator in a root shell hands off like deploy-release.sh: the SSH keys and the checkout belong to codepad.
if [[ $EUID -eq 0 ]]
then
    exec runuser -u codepad -- bash "$SOURCE/@boilerplate/tooling/rollback-release.sh" "$SOURCE" "$ENVIRONMENT" "$BACKUP" $DESTROY
fi
[[ $(id -un) = codepad ]] || fail 'run as codepad or root'
source "$SOURCE/@boilerplate/tooling/deployment-target.sh"
resolve_deploy_target "$ENVIRONMENT"
echo "Rolling back '$ENVIRONMENT' ($HOST:$PROJECT) to $BACKUP"
# ssh joins the remote arguments with spaces and the remote shell parses them again: the backup path goes quoted by
# ${BACKUP@Q}, so any path the remote checks accept arrives as one word, unexpanded. PROJECT is plain (resolver).
# Pitfall: @Q writes '…' normally, but $'…' for a path with a control character (a newline), which the remote login
# shell must understand (bash does; a plain POSIX sh does not).
ssh -o BatchMode=yes -o ConnectTimeout=15 "root@$HOST" bash -s -- "$PROJECT" "${BACKUP@Q}" $DESTROY <<'REMOTE'
set -Eeuo pipefail
project_dir=${1:?Provide deployment project root}
backup=${2:?Provide complete cold backup path}
destroy_instances=0
[[ ${3:-} != --destroy-instances ]] || destroy_instances=1
[[ $EUID -eq 0 ]]
cd "$project_dir"
[[ $(systemctl show project.service -p WorkingDirectory --value) = "$project_dir" ]]
[[ $(systemctl show project.service -p User --value) = codepad ]]
[[ $backup = "$project_dir"/runtime/releases/backup-* ]]
[[ $(realpath "$backup") = "$backup" && -f $backup/complete ]]
exec 9>/run/lock/boilerplate-release.lock
flock -n 9 || { echo 'Another host deployment is active' >&2; exit 1; }
mapfile -t roots < <(node @boilerplate/tooling/release-image.mjs roots "$backup/candidate-receipt.json")
[[ ${#roots[@]} -gt 0 ]]
source @boilerplate/tooling/release-roots.sh
for name in "${roots[@]}"
do
    bp_root_check "$name"
    [[ -e $backup/code/$name ]] || grep -Fxq "$name" "$backup/absent-roots.txt"
done
# The restore moves every collection away, node_modules included: dynamic stage instances running on them are
# waited for or refused first, as in deploy-release.sh. Nothing happens on a host without instances.
source @boilerplate/tooling/stage-deploy-guard.sh
bp_stage_drain "$project_dir/@boilerplate/tooling" - "$destroy_instances" || { echo 'Rollback refused: dynamic stage instances are in use (listed above); nothing was stopped or changed' >&2; exit 1; }
source @boilerplate/tooling/verify-restart.sh
systemctl stop project.service
bp_service_quiescent \
    "$(systemctl show project.service -p ActiveState --value)" \
    "$(systemctl show project.service -p MainPID --value)" \
    "$(systemctl show project.service -p ControlGroup --value)" \
    "$(systemctl show project.service -p Job --value)"
retained=$(runuser -u codepad -- mktemp -d "$project_dir/runtime/releases/rolled-back-XXXXXXXX")
runuser -u codepad -- mkdir -p "$retained/code" "$retained/state/runtime"
# Runs as written against fixture trees in test-release-frontend.mjs: reads only roots, backup and retained.
# BEGIN code restore
restore_path()
{
    local destination=$1 saved=$2 previous=$3
    # A carried root (frontend/package.json) sits below a directory the release does not own: parents on demand.
    if [[ -e $destination || -L $destination ]]
    then
        mkdir -p -- "$(dirname -- "$previous")"
        mv -- "$destination" "$previous"
    fi
    if [[ -e $saved || -L $saved ]]
    then
        mkdir -p -- "$(dirname -- "$destination")"
        cp -a --reflink=auto -- "$saved" "$destination"
    fi
}
for name in "${roots[@]}"
do
    restore_path "$name" "$backup/code/$name" "$retained/code/$name"
done
# END code restore
for name in datastore config secrets .env
do
    restore_path "$name" "$backup/state/$name" "$retained/state/$name"
done
for name in index vue cert mongodb
do
    restore_path "runtime/$name" "$backup/state/runtime/$name" "$retained/state/runtime/$name"
done
restore_path runtime/releases/current-receipt.json "$backup/previous-receipt.json" "$retained/receipt.json"
echo "Cold snapshot restored; failed release retained at $retained"
node_bin=$(runuser -u codepad -- bash -c 'source "$HOME/.nvm/nvm.sh"; nvm which "$(cat "$1/@boilerplate/node-version")"' bash "$project_dir")
# The unit returns to what the restored code renders, as deploy-release.sh re-provisions it forward.
# stdin is this script (bash -s) and must not be read, as in deploy-release.sh.
source @boilerplate/tooling/service-control-sync.sh
bp_service_reprovision "$project_dir" "$node_bin" < /dev/null
systemctl start project.service
export NODE_BIN="$node_bin"
export PATH="$(dirname "$node_bin"):$PATH"
bash @boilerplate/tooling/ready.sh --wait 300
REMOTE
