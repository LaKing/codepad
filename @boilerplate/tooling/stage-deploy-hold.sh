#!/bin/bash
## For a deployment that is made of several SSH sessions (an application's own deploy script that syncs through a
## shared folder between them, Flexpont's): one session that holds, for the whole deployment, what
## deploy-release.sh holds inside its single remote script. Run as root on the deployment host:
##   bash stage-deploy-hold.sh <wait-seconds, or - for the default> <destroy: 0|1>
## It takes the host's deployment lock exclusively, waits for the dynamic stage instances in use
## (stage-deploy-guard.sh), prints the line `stage-deploy-hold: held`, and then keeps both locks until its
## standard input ends. The caller reads up to that line, deploys, and closes the input; a caller that dies
## closes it too, so nothing stays locked.
## Pitfall: with no input (ssh -n, < /dev/null) it lets go at once. The caller must keep the input open.
## Needs beside it: stage-deploy-guard.sh, stage-instance.sh, stage-instance-lib.sh, stage-enter.sh.
## Exit 1 with the reason on standard error when the lock is taken or the instances did not end.
set -euo pipefail
TOOLING=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
patience=${1:?usage: stage-deploy-hold.sh <wait-seconds|-> <destroy: 0|1>}
destroy=${2:?usage: stage-deploy-hold.sh <wait-seconds|-> <destroy: 0|1>}
[ "$(id -u)" -eq 0 ] || [ -n "${STAGE_UNPRIVILEGED_TEST:-}" ] || { echo "stage-deploy-hold: run as root" >&2; exit 1; }
exec 9> "${STAGE_RELEASE_LOCK:-/run/lock/boilerplate-release.lock}"
## As in deploy-release.sh: a create holds the lock shared for seconds; where there are no instances only another
## deployment can hold it.
flock -n 9 || { [ -d "${STAGE_INSTANCES_ROOT:-/srv/stage-instances}" ] && flock -w 60 9; } || { echo "stage-deploy-hold: another host deployment is active" >&2; exit 1; }
source "$TOOLING/stage-deploy-guard.sh"
bp_stage_drain "$TOOLING" "$patience" "$destroy" || exit 1
echo 'stage-deploy-hold: held'
cat > /dev/null
