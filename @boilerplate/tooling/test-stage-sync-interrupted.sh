#!/bin/bash
## Offline regression of stage-instance.sh sync-deps --revert after a sync that did not complete, after a completed one
## with and without added system packages, and of what a revert cannot undo (stage-instance-sync.sh,
## stage-instance-sync-steps.sh, deps-check). The package list is a stub (STAGE_SYNC_PACKAGES: <scratch>/system).
##   bash @boilerplate/tooling/test-stage-sync-interrupted.sh <scratch-dir>
## A fake base and candidate under <scratch-dir>. The service and the install are stubs; a stub interrupts the sync
## with SIGKILL at the base's stop (P1), during the install (P3) or at the base's start (P4). Root discovery is the
## real one (dependencies.mjs list, with the caller's Node: STAGE_NODE), in the stub install as in the revert, so a
## module that is no longer a root is skipped exactly as the real install skips it. A dnf.sh "installs" the
## packages it names (`pkg <name>` lines) into <scratch>/system and never removes one.
## Not covered here, only on a stage host: the real install, dnf and the service.
## Prints `stage-sync-interrupted checks passed` on success. Driven by selftest-cli/selftest@worker/stage-sync-interrupted-offline.mjs.
set -uo pipefail
TOOLING=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
scratch=${1:?usage: test-stage-sync-interrupted.sh <scratch-dir>}
mkdir -p "$scratch" && scratch=$(cd "$scratch" && pwd) || exit 1
[ "$(id -u)" -ne 0 ] || { echo "run unprivileged: as root the scripts would change owners"; exit 1; }
base=$scratch/base; cand=$scratch/candidate; bin=$scratch/bin; calls=$scratch/calls.log; ledger=$scratch/base/runtime/stage-sync-unrestored
STAGE_NODE=${STAGE_NODE:-$(command -v node)}
mkdir -p "$bin"
## Stubs. <scratch>/kill-at names the step that kills the sync; start-fails and install-fails fail it once.
cat > "$bin/base-stop" << EOF
#!/bin/bash
echo "base-stop" >> "$calls"
[ "\$(cat "$scratch/kill-at" 2> /dev/null)" != base-stop ] || { rm "$scratch/kill-at"; kill -KILL \$PPID; }
EOF
cat > "$bin/base-start" << EOF
#!/bin/bash
echo "base-start" >> "$calls"
[ "\$(cat "$scratch/kill-at" 2> /dev/null)" != base-start ] || { rm "$scratch/kill-at"; kill -KILL \$PPID; sleep 1; }
[ ! -e "$scratch/start-fails" ] || { rm "$scratch/start-fails"; exit 1; }
EOF
cat > "$bin/roots" << EOF
#!/bin/bash
cd "\$1" && "$STAGE_NODE" "$TOOLING/dependencies.mjs" list | awk -F '\t' '\$1 == "module" { print \$4 }'
EOF
cat > "$bin/install" << EOF
#!/bin/bash
b=\$1; shift; echo "install \$*" >> "$calls"
[ ! -e "$scratch/install-fails" ] || { rm "$scratch/install-fails"; exit 1; }
for rel in "\$@"; do case "\$rel" in */dnf.sh) [ ! -f "\$b/\$rel" ] || sed -n 's/^pkg //p' "\$b/\$rel" | while read -r p; do touch "$scratch/system/\$p"; done ;; esac; done
for d in \$(cd "\$b" && "$STAGE_NODE" "$TOOLING/dependencies.mjs" list \$(printf '%s\n' "\$@" | xargs -n1 dirname | sort -u) | awk -F '\t' '\$1 == "module" { print \$4 }'); do
    mkdir -p "\$d/node_modules"; sha256sum < "\$d/package-lock.json" > "\$d/node_modules/.from"
    [ "\$(cat "$scratch/kill-at" 2> /dev/null)" != install ] || { rm "$scratch/kill-at"; kill -KILL \$PPID; sleep 1; }
done
EOF
cat > "$bin/verify" << EOF
#!/bin/bash
for d in "\$1"/probe-modules/*/; do [ ! -f "\$d/npm.sh" ] || [ "\$(cat "\$d/node_modules/.from" 2> /dev/null)" = "\$(sha256sum < "\$d/package-lock.json")" ] || { echo "\$d: STALE"; exit 1; }; done
EOF
## The installed packages; <scratch>/packages-fail makes the listing fail `always` or `after-install` (once extra is in).
cat > "$bin/packages" << EOF
#!/bin/bash
case "\$(cat "$scratch/packages-fail" 2> /dev/null)" in
    always) exit 23 ;;
    after-install) [ ! -e "$scratch/system/extra" ] || exit 23 ;;
esac
ls "$scratch/system"
EOF
chmod +x "$bin"/*
export STAGE_UNPRIVILEGED_TEST=1 STAGE_BASE=$base STAGE_INSTANCES_ROOT=$scratch/instances STAGE_USER STAGE_NODE STAGE_DEPS_VERIFY=$bin/verify STAGE_SYNC_PACKAGES=$bin/packages
STAGE_USER=$(id -un)
export STAGE_RELEASE_LOCK=$scratch/release.lock STAGE_CHANGE_LOCK=$scratch/change.lock
export STAGE_SYNC_BASE_STOP=$bin/base-stop STAGE_SYNC_BASE_START=$bin/base-start STAGE_SYNC_INSTALL=$bin/install STAGE_SYNC_ROOTS=$bin/roots

failed=0
pass() { echo "  ok   $1"; }
fail() { failed=1; echo "  FAIL $1"; printf '%s\n' "$2" | sed 's/^/       /'; }
## <name> <condition-command…>: evaluated with the last output in $out and exit code in $rc.
expect() { local name="$1"; shift; if "$@"; then pass "$name"; else fail "$name" "rc=$rc"$'\n'"$out"$'\n'"-- calls:"$'\n'"$(cat "$calls" 2> /dev/null)"; fi; }
si() { out=$(bash "$TOOLING/stage-instance.sh" "$@" 2>&1); rc=$?; }
sync1() { si sync-deps "$cand" --owner "${1:-run-1}" --all; }
## A base installed from its own manifests, with a receipt of them, and a candidate equal to it.
fresh()
{
    rm -rf "${scratch:?}"/{base,candidate,instances,system,calls.log,kill-at,start-fails,install-fails,packages-fail}
    mkdir -p "$base/@boilerplate" "$base/probe-modules/a" "$base/probe-modules/b" "$base/datastore/mongodb" "$base/runtime/releases" "$scratch/instances" "$scratch/system"
    echo 1 > "$base/@boilerplate/version"; echo 22 > "$base/@boilerplate/node-version"
    echo 'npm install x' > "$base/probe-modules/a/npm.sh"; echo '{"dependencies":{"x":"1"}}' > "$base/probe-modules/a/package.json"; echo '{"x":"1"}' > "$base/probe-modules/a/package-lock.json"
    echo 'pkg base-tool' > "$base/probe-modules/a/dnf.sh"; echo code > "$base/probe-modules/a/module.mjs"; echo code > "$base/probe-modules/b/module.mjs"
    "$bin/install" "$base" probe-modules/a/package-lock.json probe-modules/a/dnf.sh
    local rel files=""
    for rel in @boilerplate/version @boilerplate/node-version probe-modules/a/npm.sh probe-modules/a/package.json probe-modules/a/package-lock.json probe-modules/a/dnf.sh probe-modules/a/module.mjs probe-modules/b/module.mjs
    do files+=${files:+,}"\"$rel\":{\"mode\":420,\"sha256\":\"$(sha256sum "$base/$rel" | cut -d' ' -f1)\"}"; done
    printf '{"schema":1,"collections":["@boilerplate","probe-modules"],"rootFiles":[],"files":{%s}}\n' "$files" > "$base/runtime/releases/current-receipt.json"
    rm -rf "$scratch/own"; mkdir -p "$scratch/own"; cp -a "$base/probe-modules" "$scratch/own/"
    mkdir -p "$cand/probe-modules"; cp -a "$base/probe-modules/a" "$base/probe-modules/b" "$cand/probe-modules/"; rm -rf "$cand"/probe-modules/*/node_modules
    : > "$calls"
}
newroot() { echo 'npm install y' > "$cand/probe-modules/b/npm.sh"; echo '{"dependencies":{"y":"1"}}' > "$cand/probe-modules/b/package.json"; echo '{"y":"1"}' > "$cand/probe-modules/b/package-lock.json"; }
## The base's manifests and installed trees are its own again, its records gone and its start the last step.
restored() { diff -r --exclude=node_modules "$scratch/own/probe-modules" "$base/probe-modules" > /dev/null && cmp -s "$scratch/own/probe-modules/a/node_modules/.from" "$base/probe-modules/a/node_modules/.from" && ! [ -e "$base/runtime/stage-sync" ] && [ "$(tail -n 1 "$calls")" = base-start ]; }
clean_revert() { [ "$rc" -eq 0 ] && ! grep -q "nothing to revert" <<< "$out" && grep -q '"action":"revert".*"exit":0' <<< "$(tail -n 1 <<< "$out")" && restored; }
dc() { dout=$(bash "$TOOLING/stage-instance.sh" deps-check 2>&1); drc=$?; }

for point in base-stop install base-start
do
    fresh; echo '{"dependencies":{"x":"2"}}' > "$cand/probe-modules/a/package.json"; echo '{"x":"2"}' > "$cand/probe-modules/a/package-lock.json"
    echo "$point" > "$scratch/kill-at"; sync1; : > "$calls"
    expect "a sync killed at the base's $point leaves a pending record and no marker" eval '[ $rc -eq 137 ] && [ -f "$base/runtime/stage-sync/pending" ] && ! [ -e "$base/runtime/stage-sync/marker" ]'
    si sync-deps --revert --owner run-1; dc
    expect "after a sync killed at the base's $point, --revert restores the manifests and the installed tree, and deps-check is clean" eval 'clean_revert && [ $drc -eq 0 ]'
done

fresh; newroot; echo base-start > "$scratch/kill-at"; sync1; si sync-deps --revert --owner run-1; dc
expect "a module the sync made a root is no root after the revert: its new node_modules is removed" eval 'clean_revert && ! [ -e "$base/probe-modules/b/node_modules" ] && ! [ -e "$base/probe-modules/b/npm.sh" ] && [ $drc -eq 0 ]'
fresh; mkdir -p "$base/probe-modules/b/node_modules/old"; newroot; echo base-start > "$scratch/kill-at"; sync1; si sync-deps --revert --owner run-1; dc
expect "a node_modules that existed before cannot be restored: exit 1 naming it, recorded, deps-check names it" bash -c '[ '"$rc"' -eq 1 ] && grep -q "probe-modules/b/node_modules" <<< "$1" && grep -q "^tree run-1 .* probe-modules/b$" "$2" && ! grep -q "nothing to revert" <<< "$1" && [ '"$drc"' -eq 8 ] && grep -qF "\"reason\":\"orphaned-tree\"" <<< "$3"' _ "$out" "$ledger" "$dout"

## Path 1: the revert's own start fails; what it cannot undo is recorded before its records go.
fresh; echo 'pkg extra' >> "$cand/probe-modules/a/dnf.sh"; mkdir -p "$base/probe-modules/b/node_modules/old"; newroot
echo base-start > "$scratch/kill-at"; sync1; touch "$scratch/start-fails"; si sync-deps --revert --owner run-1
expect "a revert whose start fails keeps both limits on record and removes its state" bash -c '[ '"$rc"' -eq 1 ] && grep -q "did not become READY" <<< "$1" && ! [ -e "$2/runtime/stage-sync" ] && grep -q "^system run-1 .* probe-modules/a/dnf.sh$" "$3" && grep -q "^tree run-1 .* probe-modules/b$" "$3"' _ "$out" "$base" "$ledger"
si sync-deps --revert --owner run-1
expect "the next revert names both and exits 1, never nothing to revert" bash -c '[ '"$rc"' -eq 1 ] && ! grep -q "nothing to revert" <<< "$1" && grep -q "installed by probe-modules/a/dnf.sh" <<< "$1" && grep -q "probe-modules/b/node_modules" <<< "$1"' _ "$out"

## Path 2: a dnf.sh ran, the sync was killed, the same owner's sync completed after it.
fresh; echo 'pkg extra' >> "$cand/probe-modules/a/dnf.sh"; echo '{"x":"2"}' > "$cand/probe-modules/a/package-lock.json"
echo install > "$scratch/kill-at"; sync1; sync1
expect "a re-sync of the same owner completes and the interrupted dnf.sh stays on record, with the package it added" bash -c '[ '"$rc"' -eq 0 ] && [ -f "$1/runtime/stage-sync/marker" ] && ! [ -e "$1/runtime/stage-sync/pending" ] && [ -e "$2/system/extra" ] && grep -q "^system run-1 .* probe-modules/a/dnf.sh$" "$3" && grep -q "^package run-1 .* extra$" "$3"' _ "$base" "$scratch" "$ledger"
: > "$calls"; si sync-deps --revert --owner run-1; dc
expect "its revert restores the npm side and exits 1 naming the dnf.sh; deps-check names it" eval '[ $rc -eq 1 ] && restored && grep -q "installed by probe-modules/a/dnf.sh" <<< "$out" && [ $drc -eq 8 ] && grep -qF "{\"path\":\"probe-modules/a/dnf.sh\",\"reason\":\"system-packages\"}" <<< "$dout"'

## Path 3: with that record standing, another owner's npm-only sync and every later revert.
cp "$scratch/own/probe-modules/a/dnf.sh" "$scratch/own/probe-modules/a/package-lock.json" "$cand/probe-modules/a/"; echo '{"dependencies":{"x":"3"}}' > "$cand/probe-modules/a/package.json"
sync1 run-2
expect "the record does not stop another owner's sync" bash -c '[ '"$rc"' -eq 0 ] && grep -qx "owner=run-2" "$1/runtime/stage-sync/marker"' _ "$base"
si sync-deps --revert --owner run-3
expect "a revert by a third owner is refused (exit 7) and names the record" bash -c '[ '"$rc"' -eq 7 ] && grep -q "installed by probe-modules/a/dnf.sh" <<< "$1"' _ "$out"
: > "$calls"; si sync-deps --revert --owner run-2
expect "the second owner's revert restores its sync and still exits 1 naming the record" eval '[ $rc -eq 1 ] && restored && grep -q "installed by probe-modules/a/dnf.sh" <<< "$out"'
si sync-deps --revert --owner run-2; r1=$rc; si sync-deps --revert --owner run-3
expect "with nothing left but the record every revert exits 1, never nothing to revert" bash -c '[ '"$r1"' -eq 1 ] && [ '"$rc"' -eq 1 ] && ! grep -q "nothing to revert" <<< "$1"' _ "$out"
rm "$ledger"; si sync-deps --revert; dc
expect "once an operator removed the record a revert has nothing to do and deps-check is clean" bash -c '[ '"$rc"' -eq 0 ] && grep -q "nothing to revert" <<< "$1" && [ '"$drc"' -eq 0 ]' _ "$out"

## R5 and R6: a sync stopped before it touched the base; an install failing in the revert.
fresh; mkdir -p "$base/runtime/stage-sync/own/probe-modules/a"; echo '{' > "$base/runtime/stage-sync/own/probe-modules/a/package.json"
si sync-deps --revert --owner run-1
expect "records without a pending sync or marker are removed without stopping the base, the cut copy never used" bash -c '[ '"$rc"' -eq 0 ] && grep -q "changed nothing" <<< "$1" && ! grep -q base-stop "$2" && ! [ -e "$3/runtime/stage-sync" ] && diff -r --exclude=node_modules "$4/own/probe-modules" "$3/probe-modules" > /dev/null' _ "$out" "$calls" "$base" "$scratch"
fresh; echo '{"x":"2"}' > "$cand/probe-modules/a/package-lock.json"; echo install > "$scratch/kill-at"; sync1
sync1 run-2; r1=$rc; si sync-deps --revert --owner run-2; r2=$rc
out=$(bash -c 'source "$0/stage-deploy-guard.sh"; bp_stage_sync_same "$1" "$2"' "$TOOLING" "$base" "$cand" 2>&1); rc=$?
expect "while a sync is pending another owner's sync and revert get exit 7, and a quick deploy is refused" bash -c '[ '"$r1"' -eq 7 ] && [ '"$r2"' -eq 7 ] && [ '"$rc"' -eq 1 ] && grep -qx probe-modules/a/package-lock.json <<< "$1"' _ "$out"
touch "$scratch/install-fails"; si sync-deps --revert --owner run-1
expect "an install failing in the revert exits 1, says the base is stopped and keeps the records" bash -c '[ '"$rc"' -eq 1 ] && grep -q STOPPED <<< "$1" && [ -f "$2/runtime/stage-sync/pending" ]' _ "$out" "$base"
: > "$calls"; si sync-deps --revert --owner run-1
expect "the revert run again completes" clean_revert

## Completed syncs: what their dnf.sh added is named by the revert, which exits 1 and removes no package.
fresh; echo 'pkg extra' >> "$cand/probe-modules/a/dnf.sh"; sync1; : > "$calls"; si sync-deps --revert --owner run-1; dc
expect "a completed sync that added a package: the revert restores, names it, exits 1, keeps it installed; deps-check names it" eval '[ $rc -eq 1 ] && restored && grep -q "system package extra, added by run-1" <<< "$out" && grep -q "\"action\":\"revert\".*\"exit\":1" <<< "$(tail -n 1 <<< "$out")" && grep -q "^package run-1 .* extra$" "$ledger" && [ -e "$scratch/system/extra" ] && [ $drc -eq 8 ] && grep -qF "{\"path\":\"extra\",\"reason\":\"added-package\"}" <<< "$dout"'
fresh; echo '{"dependencies":{"x":"2"}}' > "$cand/probe-modules/a/package.json"; sync1; : > "$calls"; si sync-deps --revert --owner run-1; dc
expect "a completed sync that added no package (npm only) reverts clean with exit 0; deps-check is clean" eval 'clean_revert && ! [ -e "$ledger" ] && [ $drc -eq 0 ]'
fresh; echo '# reviewed' >> "$cand/probe-modules/a/dnf.sh"; sync1; : > "$calls"; si sync-deps --revert --owner run-1
expect "a completed sync whose changed dnf.sh added no package reverts clean with exit 0" eval 'clean_revert && ! [ -e "$ledger" ]'
fresh; echo 'pkg extra' >> "$cand/probe-modules/a/dnf.sh"; sync1; cp "$scratch/own/probe-modules/a/dnf.sh" "$cand/probe-modules/a/"; sync1
expect "a sync back to the base's own manifests records what the owner's earlier sync added" bash -c '[ '"$rc"' -eq 0 ] && grep -q "own dependencies are installed again" <<< "$1" && grep -q "^package run-1 .* extra$" "$2"' _ "$out" "$ledger"
si sync-deps --revert --owner run-1
expect "the revert after it names the package and exits 1" bash -c '[ '"$rc"' -eq 1 ] && grep -q "system package extra" <<< "$1"' _ "$out"
for when in after-install always
do
    fresh; echo "$when" > "$scratch/packages-fail"; echo 'pkg extra' >> "$cand/probe-modules/a/dnf.sh"; sync1; r1=$rc; : > "$calls"; si sync-deps --revert --owner run-1; dc
    expect "packages not listable ($when): the completed sync's revert names its dnf.sh and exits 1; deps-check is not clean" eval '[ $r1 -eq 0 ] && [ $rc -eq 1 ] && restored && grep -q "installed by probe-modules/a/dnf.sh" <<< "$out" && grep -q "^system run-1 .* probe-modules/a/dnf.sh$" "$ledger" && [ -e "$scratch/system/extra" ] && [ $drc -eq 8 ] && grep -qF "{\"path\":\"probe-modules/a/dnf.sh\",\"reason\":\"system-packages\"}" <<< "$dout"'
done
fresh; echo '{"dependencies":{"x":"2"}}' > "$cand/probe-modules/a/package.json"; sync1; echo '{"x":"2"}' > "$cand/probe-modules/a/package-lock.json"
echo base-start > "$scratch/kill-at"; sync1; : > "$calls"; si sync-deps --revert --owner run-1
expect "a later sync of the owner killed on top of a completed one: the revert restores both files" clean_revert

rm -rf "${scratch:?}"/{base,candidate,instances,system,bin,own,calls.log,kill-at,start-fails,install-fails,packages-fail,release.lock,change.lock}
[ "$failed" -eq 0 ] && echo "stage-sync-interrupted checks passed"
exit "$failed"
