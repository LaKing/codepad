#!/bin/bash
# Build the release image on a development host before the production upload. Run from the application checkout.
# Usage: build-frontend.sh <candidate> <stage> [<mounted production runtime> <starter>]
set -Eeuo pipefail
SOURCE=$(pwd -P)
candidate=$(cd -- "${1:?candidate required}" && pwd -P)
fail()
{
    echo "Frontend prebuild failed: $*" >&2
    exit 1
}
source @boilerplate/tooling/deployment-target.sh
source @boilerplate/tooling/service-control-sync.sh
resolve_deploy_target "${2:?stage required}"
exec 7> "runtime/temporary/${HOST%%.*}.lock"
flock -s -n 7 || fail "a deployment owns the stage lock"
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=15 "codepad@$HOST")
work=$({ declare -f bp_service_gate; echo 'bp_service_gate "$1" development >/dev/null && mktemp -d "$1/runtime/temporary/fe-XXXXXX"'; } | "${SSH[@]}" bash -s -- "$PROJECT")
[[ $work == "$PROJECT"/runtime/temporary/fe-?????? && ${work##*/} =~ ^fe-[A-Za-z0-9]{6}$ ]] || fail "unexpected scratch path"
basis=''
cleanup()
{
    [[ -z $basis ]] || rm -rf -- "$basis"
    "${SSH[@]}" "find $work -depth -delete"
}
trap cleanup EXIT
# Each copied bundle remains subject to the candidate builder's input and output checks. A cache miss is harmless.
if [[ -n ${3:-} && -n ${4:-} ]]
then
    basis=$(mktemp -d "$SOURCE/runtime/temporary/frontend-basis.XXXXXXXX")
    if node @boilerplate/tooling/frontend-basis.mjs "$3" "$4" "$basis" && [[ -f $basis/releases/current-receipt.json ]]
    then
        rsync -rpt -- "$basis/releases" "codepad@$HOST:$work/"
    fi
fi
sha=$(sha256sum "$candidate/receipt.json" | cut -d' ' -f1)
rsync -rpt -- "$candidate/image" "$candidate/receipt.json" "codepad@$HOST:$work/"
"${SSH[@]}" bash -s -- "$PROJECT" "$work" "$sha" <<'REMOTE'
set -Eeuo pipefail
base=$1
cd "$2"
candidate=$(pwd -P)
[[ $candidate == "$base"/runtime/temporary/fe-?????? && ! -e image/runtime ]] || exit 2
[[ $(sha256sum receipt.json | cut -d' ' -f1) = "$3" ]] || exit 2
source image/@boilerplate/tooling/service-control-sync.sh
bp_service_gate "$base" development >/dev/null
exec 6< "$base/runtime/processes/dependencies.lock"
flock -s -n 6 || { echo "Stage dependencies are being replaced" >&2; exit 1; }
node image/@boilerplate/tooling/release-image.mjs verify "$candidate"

# The regular launcher checks the installed stamps against the candidate locks before it starts a process.
# Only code and prepared dependencies enter the new instance. It gets its own empty datastore and secrets.
cd image
mkdir -p runtime/vue config secrets
if [[ -d ../releases ]]; then mv ../releases runtime/releases; fi
printf '%s\n' '{"cacheSizeGB":0.25}' > config/mongodb.json
for source in "$base"/*-*/*/node_modules "$base"/runtime/vue/node_modules
do
    target=${source#"$base/"}
    if [[ -d $source && -d ${target%/*} ]]
    then
        ln -s -- "$source" "$target"
    fi
done
cp -- "$base"/runtime/vue/package{,-lock}.json runtime/vue/
NODE_BIN=$(bp_service_env project.service NODE_BIN)
export NODE_BIN NODE_ENV=production BOILERPLATE_INSTANCE=ephemeral
export PATH="$(dirname "$NODE_BIN"):$PATH"
timeout 1200 bash @boilerplate/starter.sh --frontend-only
REMOTE
rsync -rpt -- "codepad@$HOST:$work/image/runtime/index/" "$candidate/frontend/"
"${SSH[@]}" "cat '$work/image/runtime/log/current/threads/'*.builder/current/frontend.json" | node @boilerplate/tooling/release-image.mjs attach-frontend "$candidate"
