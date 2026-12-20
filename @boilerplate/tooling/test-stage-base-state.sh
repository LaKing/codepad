#!/bin/bash
## Offline regression of stage-base-state.sh: the base instance's own state (secrets/, config/, .env) saved, checked,
## restored and adopted.
##   bash @boilerplate/tooling/test-stage-base-state.sh <scratch-dir>
## A fake base instance and state store under <scratch-dir>; the real script of this tree runs unprivileged against
## them (STAGE_UNPRIVILEGED_TEST), so no ownership changes and no root-owned store. Not covered here, only on a
## stage host: that the store is root's and unreadable to the runtime account.
## Prints `stage-base-state checks passed` on success. Driven by selftest-cli/selftest@worker/stage-base-state-offline.mjs.
set -uo pipefail
TOOLING=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
scratch=${1:?usage: test-stage-base-state.sh <scratch-dir>}
mkdir -p "$scratch" && scratch=$(cd "$scratch" && pwd) || exit 1
[ "$(id -u)" -ne 0 ] || { echo "run unprivileged: as root the script would write a real store"; exit 1; }
base=$scratch/base; store=$scratch/store; foreign=$scratch/foreign
rm -rf "${scratch:?}"/{base,store,foreign}
mkdir -p "$base/@boilerplate" "$base/datastore/mongodb" "$base/secrets/keys" "$base/config" "$foreign/secrets" "$foreign/config"
echo 1 > "$base/@boilerplate/version"
node_of() { printf '{\n    "%s": {\n        "nodeId": "%s"\n    }\n}\n' "$1" "$2"; }
node_of stage.example 28b1 > "$base/config/db-ipconfig.json"
echo own-session > "$base/secrets/session-secret.json"; echo own-key > "$base/secrets/keys/provider.json"; echo budget > "$base/config/mongodb.json"
echo 'HEXHASH_HOSTNAME=example' > "$base/.env"
node_of other.example a205 > "$foreign/config/db-ipconfig.json"; echo foreign-session > "$foreign/secrets/session-secret.json"
export STAGE_UNPRIVILEGED_TEST=1 STAGE_BASE=$base STAGE_BASE_STATE_ROOT=$store STAGE_BASE_HOSTNAME=stage.example STAGE_BASE_STATE_KEEP=2 STAGE_NODE
STAGE_NODE=$(command -v node)

failed=0
pass() { echo "  ok   $1"; }
fail() { failed=1; echo "  FAIL $1"; printf '%s\n' "$2" | sed 's/^/       /'; }
## <name> <condition-command…>: evaluated with the last output in $out and exit code in $rc.
expect() { local name="$1"; shift; if "$@"; then pass "$name"; else fail "$name" "rc=$rc"$'\n'"$out"; fi; }
bs() { out=$(bash "$TOOLING/stage-base-state.sh" "$@" 2>&1); rc=$?; }
says() { grep -qF -- "$1" <<< "$out"; }

bs check
expect "with nothing saved, check reports it and the live node" bash -c '[ '"$rc"' -eq 0 ] && grep -qx "saved: none" <<< "$1" && grep -qx "identity: unsaved" <<< "$1" && grep -qx "live: node 28b1" <<< "$1"' _ "$out"
bs restore --missing
expect "restore without a saved state fails and names the way in" bash -c '[ '"$rc"' -eq 1 ] && grep -q "adopt" <<< "$1"' _ "$out"
bs save
expect "save publishes a version holding secrets, config and the .env" bash -c '[ '"$rc"' -eq 0 ] && [ -f "$1/current/secrets/keys/provider.json" ] && [ -f "$1/current/config/mongodb.json" ] && [ -f "$1/current/env" ] && grep -qx "node=28b1" "$1/current/identity"' _ "$store"
bs check
expect "an unchanged base is the same as its saved state" bash -c 'grep -qx "identity: same" <<< "$1" && grep -qx "same 5" <<< "$1" && ! grep -qE "^(missing|changed|added) " <<< "$1"' _ "$out"

rm "$base/secrets/session-secret.json"; echo rotated > "$base/secrets/keys/provider.json"; echo new > "$base/config/extra.json"
bs check
expect "check names what is missing, changed and added, and nothing of their content" bash -c 'grep -qx "missing secrets/session-secret.json" <<< "$1" && grep -qx "changed secrets/keys/provider.json" <<< "$1" && grep -qx "added config/extra.json" <<< "$1" && ! grep -q "own-\|rotated" <<< "$1"' _ "$out"
## Stands in for the starter, which holds this lock for its whole life. `exec` makes the holder one process to end.
mkdir -p "$base/runtime/processes"
( exec 4> "$base/runtime/processes/application.lock"; flock -n 4; exec sleep 30 ) & holder=$!
sleep 0.5
bs restore --missing
expect "restore refuses a running base instance" bash -c '[ '"$rc"' -eq 1 ] && grep -q "is running" <<< "$1"' _ "$out"
kill "$holder" 2> /dev/null; wait "$holder" 2> /dev/null
bs restore --missing
expect "restore --missing puts back the absent file and keeps a changed one" bash -c '[ '"$rc"' -eq 0 ] && [ "$(cat "$1/secrets/session-secret.json")" = own-session ] && [ "$(cat "$1/secrets/keys/provider.json")" = rotated ] && [ -f "$1/config/extra.json" ]' _ "$base"
expect "restore --missing names the file it restored" says "restored secrets/session-secret.json"
rm -rf "$base/runtime"
bs restore --missing
expect "restore creates a missing application.lock without truncating or owning it" bash -c '[ '"$rc"' -eq 0 ] && [ -O "$1/runtime/processes/application.lock" ]' _ "$base"

## The 2026-11-15 shape: another instance's secrets and config copied over the base.
cp "$foreign/config/db-ipconfig.json" "$base/config/db-ipconfig.json"; cp "$foreign/secrets/session-secret.json" "$base/secrets/session-secret.json"
bs check
expect "a state without this host's node is reported as an absent identity" says "identity: absent"
bs save
expect "save refuses a state that does not carry this host's node" bash -c '[ '"$rc"' -eq 1 ] && grep -q "holds no node identity for stage.example" <<< "$1"' _ "$out"
node_of stage.example 0f0f > "$base/config/db-ipconfig.json"
bs check
expect "a node minted over a foreign copy differs from the saved identity" says "identity: differs"
bs save
expect "save refuses a changed node identity" bash -c '[ '"$rc"' -eq 1 ] && grep -q "new-identity" <<< "$1"' _ "$out"
expect "a refused save leaves the reference as it was" bash -c 'grep -qx "node=28b1" "$1/current/identity" && [ "$(ls -d "$1"/s-* | wc -l)" -eq 1 ]' _ "$store"
bs restore --all
expect "restore --all replaces the whole state with the saved one" bash -c '[ '"$rc"' -eq 0 ] && grep -q 28b1 "$1/config/db-ipconfig.json" && [ "$(cat "$1/secrets/session-secret.json")" = own-session ] && [ "$(cat "$1/secrets/keys/provider.json")" = own-key ] && ! [ -e "$1/config/extra.json" ] && [ -f "$1/.env" ]' _ "$base"
expect "restore --all moves the replaced state aside and deletes nothing" bash -c 'aside=$(ls -d "$1"/replaced-* | head -n 1) && [ "$(cat "$aside/secrets/session-secret.json")" = foreign-session ] && grep -q 0f0f "$aside/config/db-ipconfig.json" && [ -f "$aside/.env" ]' _ "$store"

bs adopt "$foreign"
expect "adopt refuses a directory that is not this instance's state" bash -c '[ '"$rc"' -eq 1 ] && grep -q "holds no node identity" <<< "$1"' _ "$out"
node_of stage.example 0f0f > "$base/config/db-ipconfig.json"
sleep 1; bs save --new-identity
expect "save --new-identity accepts a deliberate change of node" bash -c '[ '"$rc"' -eq 0 ] && grep -qx "node=0f0f" "$1/current/identity"' _ "$store"
sleep 1; bs adopt "$base"
sleep 1; bs save
expect "retention keeps the newest versions only" bash -c '[ '"$rc"' -eq 0 ] && [ "$(ls -d "$1"/s-* | wc -l)" -eq 2 ]' _ "$store"
bs list
expect "list names the versions and marks the current one" bash -c '[ "$(grep -c "^s-" <<< "$1")" -eq 2 ] && [ "$(grep -c "(current)$" <<< "$1")" -eq 1 ]' _ "$out"
rm "$store/current/env"; echo 'KEPT=1' > "$base/.env"
bs restore --all
expect "restore --all leaves the .env alone when the saved version holds none" bash -c '[ '"$rc"' -eq 0 ] && grep -qx "KEPT=1" "$1/.env"' _ "$base"
bs set-aside
expect "set-aside moves the secrets away and leaves an empty directory" bash -c '[ '"$rc"' -eq 0 ] && [ -d "$1/secrets" ] && [ -z "$(ls -A "$1/secrets")" ] && [ -f "$1/config/db-ipconfig.json" ] && ls "$2"/replaced-*/secrets/keys/provider.json > /dev/null' _ "$base" "$store"
bs restore
expect "restore without a mode is a usage error" test "$rc" -eq 2
bs frobnicate
expect "an unknown verb is a usage error" test "$rc" -eq 2

rm -rf "${scratch:?}"/{base,store,foreign}
[ "$failed" -eq 0 ] && echo "stage-base-state checks passed" || { echo "stage-base-state checks FAILED"; exit 1; }
