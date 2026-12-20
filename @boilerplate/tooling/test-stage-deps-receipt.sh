#!/bin/bash
## Offline regression of stage-instance.sh deps-check (stage-deps-receipt.mjs): does the base run the dependency
## manifests its release receipt records, and whose sync stands if not.
##   bash @boilerplate/tooling/test-stage-deps-receipt.sh <scratch-dir>
## A fake base with a receipt written here; `dependencies.sh verify` is a stub (STAGE_DEPS_VERIFY) that fails while
## <scratch>/verify-fails exists, and the base's Node is the caller's (STAGE_NODE). Not covered here, only on a stage
## host: the real verify of the installed trees.
## Prints `stage-deps-receipt checks passed` on success. Driven by selftest-cli/selftest@worker/stage-deps-receipt-offline.mjs.
set -uo pipefail
TOOLING=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
scratch=${1:?usage: test-stage-deps-receipt.sh <scratch-dir>}
mkdir -p "$scratch" && scratch=$(cd "$scratch" && pwd) || exit 1
base=$scratch/base
rm -rf "${scratch:?}"/{base,verify,verify-fails}
mkdir -p "$base/@boilerplate" "$base/probe-modules/a/node_modules/x" "$base/datastore/mongodb" "$base/runtime/releases"
echo 1 > "$base/@boilerplate/version"; echo 22 > "$base/@boilerplate/node-version"
echo '{"dependencies":{}}' > "$base/probe-modules/a/package.json"; echo '{"lockfileVersion":3}' > "$base/probe-modules/a/package-lock.json"
echo '{"name":"x"}' > "$base/probe-modules/a/node_modules/x/package.json"; echo code > "$base/probe-modules/a/module.mjs"
printf '#!/bin/bash\nif [ -e "%s/verify-fails" ]; then echo "probe-modules/a: prepared tree is STALE"; exit 1; fi\n' "$scratch" > "$scratch/verify"
chmod +x "$scratch/verify"
export STAGE_UNPRIVILEGED_TEST=1 STAGE_BASE=$base STAGE_DEPS_VERIFY=$scratch/verify STAGE_NODE
STAGE_NODE=${STAGE_NODE:-$(command -v node)}
## The receipt as a release writes it, for the listed files of the base as they are now.
receipt()
{
    local rel files=""
    for rel in "$@"; do files+=${files:+,}"\"$rel\":{\"mode\":420,\"sha256\":\"$(sha256sum "$base/$rel" | cut -d' ' -f1)\"}"; done
    printf '{"schema":1,"collections":["@boilerplate","probe-modules"],"rootFiles":["deployment-scope.json"],"files":{%s}}\n' "$files" > "$base/runtime/releases/current-receipt.json"
}
recorded=(@boilerplate/version @boilerplate/node-version probe-modules/a/package.json probe-modules/a/package-lock.json probe-modules/a/module.mjs)

failed=0
pass() { echo "  ok   $1"; }
fail() { failed=1; echo "  FAIL $1"; printf '%s\n' "$2" | sed 's/^/       /'; }
## <name> <condition-command…>: evaluated with the last output in $out, its last line in $json and exit code in $rc.
expect() { local name="$1"; shift; if "$@"; then pass "$name"; else fail "$name" "rc=$rc"$'\n'"$out"; fi; }
dc() { out=$(bash "$TOOLING/stage-instance.sh" deps-check 2>&1); rc=$?; json=$(tail -n 1 <<< "$out"); }

dc
expect "without a receipt and a sync it cannot tell: unknown, exit 1" bash -c '[ '"$rc"' -eq 1 ] && grep -q "\"status\":\"unknown\"" <<< "$1" && grep -q "\"receipt\":null" <<< "$1"' _ "$json"
receipt "${recorded[@]}"
dc
expect "the base running exactly its receipt's manifests, verified, is a match (exit 0) with no owner" bash -c '[ '"$rc"' -eq 0 ] && grep -q "\"status\":\"match\",\"receipt\":\"[0-9a-f]\{64\}\",\"owner\":null,\"since\":null,\"deviating\":\[\],\"installed\":true}$" <<< "$1"' _ "$json"
echo '{"dependencies":{"tiny":"1.0.0"}}' > "$base/probe-modules/a/package.json"
dc
expect "a changed manifest without any record of a sync is a mismatch (exit 8), never a match" bash -c '[ '"$rc"' -eq 8 ] && grep -qF "{\"path\":\"probe-modules/a/package.json\",\"reason\":\"changed\"}" <<< "$1" && grep -q "\"owner\":null" <<< "$1" && grep -qx "changed probe-modules/a/package.json" <<< "$2"' _ "$json" "$out"
mkdir -p "$base/runtime/stage-sync/own/probe-modules/a"
printf 'owner=run-1\ncandidate=/srv/c\ntime=2026-11-16T20:00:00Z\nfile=%s probe-modules/a/package.json\nfile=%s frontend/package.json\n' "$(sha256sum "$base/probe-modules/a/package.json" | cut -d' ' -f1)" 0 > "$base/runtime/stage-sync/marker"
dc
expect "a recorded sync names its owner and time; a synced file the receipt cannot know is named synced" bash -c '[ '"$rc"' -eq 8 ] && grep -q "\"owner\":\"run-1\",\"since\":\"2026-11-16T20:00:00Z\"" <<< "$1" && grep -qF "{\"path\":\"frontend/package.json\",\"reason\":\"synced\"}" <<< "$1" && grep -qx "owner: run-1 since 2026-11-16T20:00:00Z" <<< "$2"' _ "$json" "$out"
rm "$base/runtime/stage-sync/marker"
dc
expect "sync state without a marker (a sync that stopped before publishing it) is a mismatch naming it" bash -c '[ '"$rc"' -eq 8 ] && grep -qF "{\"path\":\"runtime/stage-sync\",\"reason\":\"interrupted-sync\"}" <<< "$1" && grep -qF "\"reason\":\"changed\"" <<< "$1"' _ "$json"
rm -rf "$base/runtime/stage-sync"; receipt "${recorded[@]}"
mkdir -p "$base/probe-modules/b"; echo '{}' > "$base/probe-modules/b/package.json"; rm "$base/probe-modules/a/package-lock.json"
dc
expect "a manifest in a receipt collection the receipt does not list is unrecorded; a recorded one gone is missing" bash -c '[ '"$rc"' -eq 8 ] && grep -qF "{\"path\":\"probe-modules/b/package.json\",\"reason\":\"unrecorded\"}" <<< "$1" && grep -qF "{\"path\":\"probe-modules/a/package-lock.json\",\"reason\":\"missing\"}" <<< "$1"' _ "$json"
rm -r "$base/probe-modules/b"; echo '{"lockfileVersion":3}' > "$base/probe-modules/a/package-lock.json"; receipt "${recorded[@]}"
## An application frontend manifest: installed and consistent (verify passes), no sync, but no release carries it.
mkdir -p "$base/frontend"; echo '{"dependencies":{"vue":"3.0.0"}}' > "$base/frontend/package.json"; echo '{"lockfileVersion":3}' > "$base/frontend/package-lock.json"
dc
expect "an installed, verified frontend set no release records is a mismatch (exit 8), named unreleased" bash -c '[ '"$rc"' -eq 8 ] && grep -q "\"status\":\"mismatch\"" <<< "$1" && grep -qF "{\"path\":\"frontend/package-lock.json\",\"reason\":\"unreleased\"},{\"path\":\"frontend/package.json\",\"reason\":\"unreleased\"}" <<< "$1" && grep -q "\"owner\":null" <<< "$1" && grep -q "\"installed\":true" <<< "$1"' _ "$json"
## The same set reached through a link, into a pruned directory: the verifier reads through it, so must this check.
mkdir -p "$base/runtime/frontend-manifests"; mv "$base/frontend"/* "$base/runtime/frontend-manifests/"; rmdir "$base/frontend"; ln -s runtime/frontend-manifests "$base/frontend"
dc
expect "a frontend reached through a link is judged like a real one: mismatch (exit 8), named unreleased" bash -c '[ '"$rc"' -eq 8 ] && grep -qF "{\"path\":\"frontend/package-lock.json\",\"reason\":\"unreleased\"},{\"path\":\"frontend/package.json\",\"reason\":\"unreleased\"}" <<< "$1" && grep -q "\"installed\":true" <<< "$1"' _ "$json"
rm -r "$base/frontend" "$base/runtime/frontend-manifests"; mkdir -p "$scratch/elsewhere/c" "$base/probe-modules/d"
echo '{"dependencies":{"c":"1"}}' > "$scratch/elsewhere/c/package.json"; echo '{}' > "$scratch/elsewhere/d.json"
ln -s "$scratch/elsewhere/c" "$base/probe-modules/c"; ln -s "$scratch/elsewhere/d.json" "$base/probe-modules/d/package.json"
ln -s .. "$base/probe-modules/a/loop"; ln -s "$scratch/absent.json" "$base/probe-modules/d/package-lock.json"
dc
expect "a linked collection directory and a linked manifest file are judged; a link loop ends; a dangling manifest link is named" bash -c '[ '"$rc"' -eq 8 ] && grep -qF "{\"path\":\"probe-modules/c/package.json\",\"reason\":\"unrecorded\"}" <<< "$1" && grep -qF "{\"path\":\"probe-modules/d/package.json\",\"reason\":\"unrecorded\"}" <<< "$1" && grep -qF "{\"path\":\"probe-modules/d/package-lock.json\",\"reason\":\"unresolvable-link\"}" <<< "$1" && ! grep -qF "/loop/" <<< "$1"' _ "$json"
rm -r "$base/probe-modules/c" "$base/probe-modules/d" "$base/probe-modules/a/loop" "$scratch/elsewhere"
dc
expect "with the links gone the base is a match again" test "$rc" -eq 0
touch "$scratch/verify-fails"
dc
expect "manifests as recorded but installed trees that do not verify are a mismatch carrying the reason" bash -c '[ '"$rc"' -eq 8 ] && grep -qF "\"deviating\":[],\"installed\":\"probe-modules/a: prepared tree is STALE\"" <<< "$1"' _ "$json"
rm "$scratch/verify-fails" "$base/runtime/releases/current-receipt.json"; mkdir -p "$base/runtime/stage-sync"
printf 'owner=run-2\ntime=2026-11-16T21:00:00Z\nfile=%s probe-modules/a/package.json\n' 0 > "$base/runtime/stage-sync/marker"
dc
expect "a sync on record is a mismatch even without a receipt, never unknown" bash -c '[ '"$rc"' -eq 8 ] && grep -q "\"owner\":\"run-2\"" <<< "$1" && grep -qF "\"reason\":\"synced\"" <<< "$1"' _ "$json"
printf 'owner=run-2\ntime=2026-11-16T22:00:00Z\nfile=probe-modules/a/package.json\n' > "$base/runtime/stage-sync/pending"
dc
expect "a pending sync beside a marker (a later sync of the owner that stopped) is named an interrupted sync" bash -c '[ '"$rc"' -eq 8 ] && grep -qF "{\"path\":\"runtime/stage-sync\",\"reason\":\"interrupted-sync\"}" <<< "$1"' _ "$json"
rm -rf "$base/runtime/stage-sync"; receipt "${recorded[@]}"
printf 'system run-3 2026-11-16T23:00:00Z probe-modules/a/dnf.sh\ntree run-3 2026-11-16T23:00:00Z probe-modules/b\npackage run-3 2026-11-16T23:00:00Z extra.x86_64\n' > "$base/runtime/stage-sync-unrestored"
dc
expect "what a revert could not undo keeps the base a mismatch (exit 8), each entry named" bash -c '[ '"$rc"' -eq 8 ] && grep -qF "{\"path\":\"probe-modules/a/dnf.sh\",\"reason\":\"system-packages\"}" <<< "$1" && grep -qF "{\"path\":\"probe-modules/b/node_modules\",\"reason\":\"orphaned-tree\"}" <<< "$1" && grep -qF "{\"path\":\"extra.x86_64\",\"reason\":\"added-package\"}" <<< "$1"' _ "$json"
rm "$base/runtime/stage-sync-unrestored"
dc
expect "once an operator removed that record the base is a match again" test "$rc" -eq 0

rm -rf "${scratch:?}"/{base,verify,verify-fails}
[ "$failed" -eq 0 ] && echo "stage-deps-receipt checks passed" || { echo "stage-deps-receipt checks FAILED"; exit 1; }
