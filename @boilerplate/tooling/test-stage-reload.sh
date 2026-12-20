#!/bin/bash
## Offline regression of the modules tier's load diff and restart branches (stage-load.sh, stage-reload.sh).
##   bash @boilerplate/tooling/test-stage-reload.sh <scratch-dir>
## A fake candidate and a fake instance under <scratch-dir>: the instance's restart.sh, ready.sh, reload.sh and
## stage-node-env.sh are stubs that log their calls, so no application, service or thread is reachable. The real
## stage-load.sh and stage-reload.sh of this tree run unprivileged against them (real rsync).
## Prints `stage-reload checks passed` on success. Driven by selftest-cli/selftest@worker/stage-reload-offline.mjs.
set -uo pipefail
TOOLING=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
scratch=${1:?usage: test-stage-reload.sh <scratch-dir>}
mkdir -p "$scratch" && scratch=$(cd "$scratch" && pwd) || exit 1
cand=$scratch/candidate
inst=$scratch/instance
calls=$scratch/calls.log
rm -rf "$cand" "$inst" "$calls"
mkdir -p "$cand/probe-modules/a/selftest@worker" "$cand/probe-modules/b" "$inst/@boilerplate/tooling" "$inst/runtime"
echo one > "$cand/probe-modules/a/module.mjs"
echo two > "$cand/probe-modules/a/selftest@worker/t.mjs"
echo three > "$cand/probe-modules/b/gone.mjs"
echo four > "$cand/probe-modules/b/same.mjs"
echo entry > "$cand/entry.mjs"
mkdir -p "$cand/probe-modules/a/node_modules" && echo dep > "$cand/probe-modules/a/node_modules/x.js"

## Stubs: each logs `<name> <args>`; reload.sh answers with STUB_RELOAD_RC and a line in reload.sh's own format.
echo ': instance env stub' > "$inst/@boilerplate/tooling/stage-node-env.sh"
printf '#!/bin/bash\necho "restart.sh $*" >> "%s"\n' "$calls" > "$inst/restart.sh"
printf '#!/bin/bash\necho "ready.sh $*" >> "%s"\nexit "${STUB_READY_RC:-0}"\n' "$calls" > "$inst/@boilerplate/tooling/ready.sh"
cat > "$inst/@boilerplate/tooling/reload.sh" << EOF
#!/bin/bash
echo "reload.sh \$*" >> "$calls"
case "\${STUB_RELOAD_RC:-0}" in
    0) echo "reload: restarted worker (service) in 1.0 s" ;;
    3) echo "FULL RESTART — entry.mjs: outside every module collection"; echo "reload: --scoped-only, nothing was restarted" ;;
    *) echo "RELOAD FAILED: wave 1: worker" ;;
esac
exit "\${STUB_RELOAD_RC:-0}"
EOF

## As root (the tier's own account on a stage host) the scripts run the stubs as codepad, who must write the log.
if [ "$(id -u)" -eq 0 ]
then
    touch "$calls"
    chown -R codepad:codepad "$scratch"
fi

failed=0
pass() { echo "  ok   $1"; }
fail() { failed=1; echo "  FAIL $1"; printf '%s\n' "$2" | sed 's/^/       /'; }
## <name> <condition-command…>: the condition is evaluated with the last output in $out.
expect() { local name="$1"; shift; if "$@"; then pass "$name"; else fail "$name" "$out"$'\n'"-- list:"$'\n'"$(cat "$inst/runtime/modules-tier/changed-paths.tsv" 2> /dev/null)"$'\n'"-- calls:"$'\n'"$(cat "$calls" 2> /dev/null)"; fi; }
load() { out=$(cd "$cand" && bash "$TOOLING/stage-load.sh" "$inst" probe-modules entry.mjs 2>&1); }
restart() { : > "$calls"; out=$(cd "$cand" && bash "$TOOLING/stage-reload.sh" "$inst" 2>&1); rc=$?; }
paths() { awk -F'\t' '$1 == "path" { print $2 }' "$inst/runtime/modules-tier/changed-paths.tsv" | sort | paste -sd ' ' -; }
pending() { [ -e "$inst/runtime/modules-tier/restart-pending" ]; }

load
expect "first load lists every file, node_modules excluded" test "$(paths)" = "entry.mjs probe-modules/a/module.mjs probe-modules/a/selftest@worker/t.mjs probe-modules/b/gone.mjs probe-modules/b/same.mjs"
expect "a load leaves restart-pending" pending
restart
expect "scoped: reload.sh gets exactly the changed paths, ready" bash -c '[ '"$rc"' -eq 0 ] && grep -q "^stage-reload: SCOPED — restarted worker" <<< "$1" && grep -qx "reload.sh --scoped-only --timeout 240 --task-timeout 300 probe-modules/a/module.mjs probe-modules/a/selftest@worker/t.mjs probe-modules/b/gone.mjs probe-modules/b/same.mjs entry.mjs" "$2"' _ "$out" "$calls"
expect "a completed restart clears restart-pending" bash -c '! [ -e "$1" ]' _ "$inst/runtime/modules-tier/restart-pending"

load
restart
expect "an unchanged load restarts nothing" bash -c '[ '"$rc"' -eq 0 ] && grep -q "^stage-reload: SKIPPED" <<< "$1" && ! [ -s "$2" ]' _ "$out" "$calls"

echo changed > "$cand/probe-modules/a/selftest@worker/t.mjs"
rm "$cand/probe-modules/b/gone.mjs"
touch -d 2001-01-01 "$cand/probe-modules/b/same.mjs"
chmod +x "$cand/probe-modules/a/module.mjs"
load
expect "an edit and a deletion are listed; a time or mode change is not" test "$(paths)" = "probe-modules/a/selftest@worker/t.mjs probe-modules/b/gone.mjs"

## The drive died after the load: no restart ran. The next load must ask for a full restart.
echo again > "$cand/probe-modules/a/selftest@worker/t.mjs"
load
restart
expect "an incomplete previous restart forces FULL restart + ready" bash -c '[ '"$rc"' -eq 0 ] && grep -q "^stage-reload: FULL restart — the previous drive" <<< "$1" && [ "$(sed "s/ *$//" "$2" | paste -sd "|" -)" = "restart.sh|ready.sh --wait 300" ] && ! [ -e "$3" ]' _ "$out" "$calls" "$inst/runtime/modules-tier/restart-pending"

echo entry2 > "$cand/entry.mjs"
load
STUB_RELOAD_RC=3 restart
expect "a FULL RESTART plan falls back with the plan's reason" bash -c '[ '"$rc"' -eq 0 ] && grep -q "^stage-reload: FULL restart — the plan needs it: entry.mjs: outside" <<< "$1" && grep -q "^restart.sh" "$2"' _ "$out" "$calls"

echo entry3 > "$cand/entry.mjs"
load
STUB_RELOAD_RC=1 restart
expect "a failed scoped reload falls back to a full restart" bash -c '[ '"$rc"' -eq 0 ] && grep -q "^stage-reload: FULL restart — the scoped reload failed (reload.sh exit 1: RELOAD FAILED" <<< "$1" && grep -q "^restart.sh" "$2"' _ "$out" "$calls"

echo entry4 > "$cand/entry.mjs"
load
STUB_RELOAD_RC=1 STUB_READY_RC=1 restart
expect "a full restart that does not get ready fails and keeps restart-pending" bash -c '[ '"$rc"' -eq 1 ] && [ -e "$1" ]' _ "$inst/runtime/modules-tier/restart-pending"

rm -f "$inst/runtime/modules-tier/changed-paths.tsv"
restart
expect "a missing list falls back to a full restart" bash -c '[ '"$rc"' -eq 0 ] && grep -q "^stage-reload: FULL restart — no changed-path list" <<< "$1"' _ "$out"

out=$(cd "$cand" && bash "$TOOLING/stage-load.sh" "$inst" probe-modules no-such-file 2>&1)
lrc=$?
expect "a missing item fails the load and writes no list" bash -c '[ '"$lrc"' -eq 1 ] && ! [ -e "$1" ] && [ -e "$2" ]' _ "$inst/runtime/modules-tier/changed-paths.tsv" "$inst/runtime/modules-tier/restart-pending"

rm -rf "$cand" "$inst" "$calls"
[ "$failed" -eq 0 ] && echo "stage-reload checks passed"
exit "$failed"
