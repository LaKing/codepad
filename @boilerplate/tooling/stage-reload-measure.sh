#!/bin/bash
## Operator measurement on a running stage instance: one scoped reload of a harmless path, then one full restart,
## each timed to readiness, with the thread readiness after each. Changes no file; it restarts stage threads.
##   bash @boilerplate/tooling/stage-reload-measure.sh <instance> [<module path>]
## The default path is a worker-only selftest file, so the scoped half restarts the worker alone. Run it as root
## (the instance's scripts then run as codepad) or as codepad, on the stage host only, and never beside a devpanel
## drive or another reload/verify: it warns when the modules tier's restart-pending marker is present.
## Numbers to record: the two `measure:` lines (scoped-reload.md, "Timing").
set -uo pipefail
instance=${1:?usage: stage-reload-measure.sh <instance> [<module path>]}
target=${2:-@system-modules/selftest-cli/selftest@worker/reload-cli-plan.mjs}
cd "$instance" || exit 2
[ -e "$target" ] || { echo "measure: $target does not exist in $instance"; exit 2; }
[ -e runtime/modules-tier/restart-pending ] && echo "measure: WARNING runtime/modules-tier/restart-pending exists — a drive may be in progress: $(head -n 1 runtime/modules-tier/restart-pending)"

as_instance()
{
    local body='cd "$1" && source @boilerplate/tooling/stage-node-env.sh "$1" && shift && exec bash "$@"'
    if [ "$(id -u)" -eq 0 ]; then runuser -u codepad -- bash -c "$body" _ "$instance" "$@"; else bash -c "$body" _ "$instance" "$@"; fi
}
seconds() { local d=$((($(date +%s%N) - $1) / 100000000)); echo "$((d / 10)).$((d % 10))"; }

echo "== before"
as_instance @boilerplate/tooling/ready.sh || { echo "measure: the instance is not ready; nothing restarted"; exit 1; }
echo "== plan"
as_instance @boilerplate/tooling/reload.sh --plan "$target" || exit 1
echo "== scoped reload of $target"
t=$(date +%s%N)
as_instance @boilerplate/tooling/reload.sh --scoped-only "$target"
scoped_rc=$?
scoped=$(seconds "$t")
as_instance @boilerplate/tooling/ready.sh
echo "== full restart"
t=$(date +%s%N)
as_instance restart.sh
full_rc=$?
restart=$(seconds "$t")
as_instance @boilerplate/tooling/ready.sh --wait 600
ready_rc=$?
full=$(seconds "$t")
echo "measure: scoped reload ${scoped} s (exit $scoped_rc) — $target"
echo "measure: full restart ${full} s to ready (restart.sh ${restart} s, exit $full_rc; ready exit $ready_rc)"
echo "measure: release receipt $(sha256sum runtime/releases/current-receipt.json 2> /dev/null | cut -c1-16), framework $(cat @boilerplate/version)"
[ "$scoped_rc" -eq 0 ] && [ "$full_rc" -eq 0 ] && [ "$ready_rc" -eq 0 ]
