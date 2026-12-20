#!/bin/bash
## Offline regression of the dynamic stage instances' logic (stage-instance.sh, stage-instance-create.sh,
## stage-golden.sh verify/prune, stage-reload.sh's full restart of a dynamic instance, and what a deployment does
## about instances: stage-deploy-guard.sh and its place in the deploy scripts; sync-deps, including an application
## frontend/ manifest only the candidate has).
##   bash @boilerplate/tooling/test-stage-instance.sh <scratch-dir>
## A fake base instance, golden copy and candidate under <scratch-dir>; systemd-run, systemctl, mount and umount
## are stubs that keep unit states as files and log their calls, so no unit, namespace, mount or application is
## reachable. The real scripts of this tree run unprivileged against them (STAGE_UNPRIVILEGED_TEST).
## Not covered here, only on a stage host: the unit's namespaces and limits, the overlay, a real start.
## Prints `stage-instance checks passed` on success. Driven by selftest-cli/selftest@worker/stage-instance-offline.mjs.
set -uo pipefail
TOOLING=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
scratch=${1:?usage: test-stage-instance.sh <scratch-dir>}
mkdir -p "$scratch" && scratch=$(cd "$scratch" && pwd) || exit 1
[ "$(id -u)" -ne 0 ] || { echo "run unprivileged: as root the scripts would enter real namespaces and change owners"; exit 1; }
base=$scratch/base; cand=$scratch/candidate; golden=$scratch/golden; bin=$scratch/bin; calls=$scratch/calls.log
rm -rf "${scratch:?}"/{base,candidate,golden,bin,instances,units,calls.log,release.lock,change.lock}
mkdir -p "$base/@boilerplate/tooling" "$base/probe-modules/a/node_modules" "$base/datastore/mongodb" "$base/config" "$base/secrets" "$base/runtime/index" "$base/runtime/vue" \
    "$cand/@boilerplate/tooling" "$cand/probe-modules/a/node_modules" "$cand/config" "$cand/secrets" "$golden/v-1/mongodb/data" "$golden/v-1/document-files" "$golden/v-1/instance/config" "$bin" "$scratch/units"
echo 1 > "$base/@boilerplate/version"; echo 1 > "$cand/@boilerplate/version"
echo '{"dependencies":{}}' | tee "$base/probe-modules/a/package.json" > "$cand/probe-modules/a/package.json"
echo dep > "$base/probe-modules/a/node_modules/x.js"; echo stale > "$cand/probe-modules/a/node_modules/x.js"
echo code > "$cand/probe-modules/a/module.mjs"; echo entry > "$cand/entry.mjs"
echo candidate-secret > "$cand/secrets/s.json"; echo candidate-config > "$cand/config/c.json"
echo base-secret > "$base/secrets/mongodb-credentials.json"; echo '{"cacheSizeGB": 1}' > "$base/config/mongodb.json"; echo other > "$base/config/mail-send.json"
echo base-build > "$base/runtime/index/app"; mkdir "$base/runtime/index/app.building"; echo half > "$base/runtime/index/app.building/x"; echo deps > "$base/runtime/vue/deps"
echo store > "$golden/v-1/mongodb/data/WiredTiger"; chmod a-w "$golden/v-1/mongodb/data/WiredTiger"; echo doc > "$golden/v-1/document-files/a.txt"
echo '{}' > "$golden/v-1/instance/config/db-ipconfig.json"; echo 'HEXHASH_HOSTNAME=example' > "$golden/v-1/instance/env"
hash=$(cd "$golden/v-1" && find mongodb document-files -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum | cut -d' ' -f1)
printf '{\n    "sha256": "%s"\n}\n' "$hash" > "$golden/v-1/identity.json"
ln -s v-1 "$golden/current"
## The instance's own scripts, as the candidate ships them: logging stubs.
printf 'export NODE_BIN=/bin/true\n' > "$cand/@boilerplate/tooling/stage-node-env.sh"
printf '#!/bin/bash\necho "restart.sh" >> "%s"\n' "$calls" > "$cand/restart.sh"
printf '#!/bin/bash\necho "ready.sh $*" >> "%s"\n' "$calls" > "$cand/@boilerplate/tooling/ready.sh"
cat > "$bin/systemctl" << EOF
#!/bin/bash
unit=\${@: -1}
case "\$1" in
    show) case "\$3" in ActiveState) cat "$scratch/units/\$unit" 2> /dev/null || echo inactive ;; MainPID) echo 1 ;; *) echo "[not set]" ;; esac ;;
    stop) rm -f "$scratch/units/\$unit"; echo "systemctl stop \$unit" >> "$calls" ;;
esac
EOF
cat > "$bin/systemd-run" << EOF
#!/bin/bash
echo "systemd-run \$*" >> "$calls"
for arg in "\$@"; do case "\$arg" in --unit=*) echo active > "$scratch/units/\${arg#--unit=}" ;; esac; done
EOF
printf '#!/bin/bash\npoint=${@: -1}\ntouch "${point%%/datastore/database/document-files}/runtime/stage-instance/mounted"\necho "mount $*" >> "%s"\n' "$calls" > "$bin/mount"
printf '#!/bin/bash\nrm -f "${1%%/datastore/database/document-files}/runtime/stage-instance/mounted"\necho "umount $*" >> "%s"\n' "$calls" > "$bin/umount"
chmod +x "$bin"/*
export STAGE_INSTANCE_CPU_QUOTA=800% STAGE_UNPRIVILEGED_TEST=1 STAGE_BASE=$base STAGE_GOLDEN_ROOT=$golden STAGE_INSTANCES_ROOT=$scratch/instances STAGE_USER
STAGE_USER=$(id -un)
export STAGE_RELEASE_LOCK=$scratch/release.lock STAGE_CHANGE_LOCK=$scratch/change.lock STAGE_CHANGE_LOCK_WAIT=1 STAGE_DEPLOY_POLL=1
export STAGE_SYSTEMCTL=$bin/systemctl STAGE_SYSTEMD_RUN=$bin/systemd-run STAGE_MOUNT=$bin/mount STAGE_UMOUNT=$bin/umount
inst=$STAGE_INSTANCES_ROOT

failed=0
pass() { echo "  ok   $1"; }
fail() { failed=1; echo "  FAIL $1"; printf '%s\n' "$2" | sed 's/^/       /'; }
## <name> <condition-command…>: evaluated with the last output in $out and exit code in $rc.
expect() { local name="$1"; shift; if "$@"; then pass "$name"; else fail "$name" "rc=$rc"$'\n'"$out"$'\n'"-- calls:"$'\n'"$(cat "$calls" 2> /dev/null)"; fi; }
si() { out=$(bash "$TOOLING/stage-instance.sh" "$@" 2>&1); rc=$?; }
## <action> <owner as JSON> <exit> <stopped> <stale>: the final line sync-deps prints on every exit.
sl() { printf '{"event":"stage-instance-sync","action":"%s","owner":%s,"exit":%s,"stopped":%s,"stale":%s}' "$@"; }
age() { sed -i "s/^created=.*/created=$(( $(date +%s) - $2 ))/" "$inst/$1/.stage-instance"; }

echo '{"dependencies":{"new":"1"}}' > "$cand/probe-modules/a/package.json"
si create one "$cand"
expect "a candidate with a changed package manifest is refused with exit 3 and leaves nothing" bash -c '[ '"$rc"' -eq 3 ] && grep -q "probe-modules/a/package.json" <<< "$1" && ! [ -e "$2" ]' _ "$out" "$inst/one"
cp "$base/probe-modules/a/package.json" "$cand/probe-modules/a/package.json"
mkdir -p "$cand/new-modules/b"
echo '{}' > "$cand/new-modules/b/package.json"
echo '{"applicationCollections":["new-modules"]}' > "$cand/deployment-scope.json"
si create one "$cand"
expect "a manifest in a new collection the deployment scope names is refused with exit 3" bash -c '[ '"$rc"' -eq 3 ] && grep -q "new-modules/b/package.json" <<< "$1"' _ "$out"
rm -r "$cand/new-modules" "$cand/deployment-scope.json"
## A leftover directory of the development checkout: the base has none and no scope names it.
mkdir -p "$cand/leftover"
echo '{"dependencies":{"old":"1"}}' > "$cand/leftover/package.json"
si create 'Bad_Name' "$cand"
expect "an invalid name is a usage error" test "$rc" -eq 2
si create one "$cand"
expect "create copies the candidate's code" bash -c '[ '"$rc"' -eq 0 ] && [ "$(cat "$1/probe-modules/a/module.mjs")" = code ] && [ -f "$1/entry.mjs" ]' _ "$inst/one"
expect "a leftover directory the base lacks and no scope names is not compared and not copied" bash -c '[ '"$rc"' -eq 0 ] && ! [ -e "$1/leftover" ]' _ "$inst/one"
expect "node_modules is a link to the base's prepared tree, never the candidate's" bash -c '[ "$(readlink "$1/probe-modules/a/node_modules")" = "$2/probe-modules/a/node_modules" ] && grep -qx "$2/probe-modules/a/node_modules" "$1/runtime/stage-instance/shared.list"' _ "$inst/one" "$base"
expect "the database is its own, writable copy of the golden copy's" bash -c '[ -f "$1/datastore/mongodb/data/WiredTiger" ] && ! [ -L "$1/datastore/mongodb/data" ] && ! [ "$1/datastore/mongodb/data/WiredTiger" -ef "$2/v-1/mongodb/data/WiredTiger" ] && [ -w "$1/datastore/mongodb/data/WiredTiger" ]' _ "$inst/one" "$golden"
expect "secrets are empty; config holds only the data-bound files, the cache budget and the boot switch" bash -c '[ -z "$(ls -A "$1/secrets")" ] && [ "$(ls "$1/config" | paste -sd " " -)" = "db-ipconfig.json mongodb.json selftest-runner.json" ] && grep -q "\"boot\": false" "$1/config/selftest-runner.json" && grep -q "\"concurrency\": 3" "$1/config/selftest-runner.json" && grep -qx "HEXHASH_HOSTNAME=example" "$1/.env"' _ "$inst/one"
expect "the frontend builds and dependencies start as its own copy of the base's, without a build in progress" bash -c '[ "$(cat "$1/runtime/index/app")" = base-build ] && ! [ -L "$1/runtime/index" ] && ! [ -e "$1/runtime/index/app.building" ] && [ -f "$1/runtime/vue/deps" ]' _ "$inst/one"
si create one "$cand"
expect "an existing name is refused" bash -c '[ '"$rc"' -eq 1 ] && grep -q "exists already" <<< "$1"' _ "$out"

: > "$calls"
si start one
expect "start runs a transient service in private namespaces, declared ephemeral" bash -c '[ '"$rc"' -eq 0 ] && grep -q "^systemd-run --unit=stage-instance-one.service --collect .*PrivateNetwork=yes -p PrivatePIDs=yes .*BindPaths=$2/one .*BindReadOnlyPaths=$3/probe-modules/a/node_modules .*MemoryMax=12G .*BOILERPLATE_INSTANCE=ephemeral .*/bin/bash $2/one/@boilerplate/starter.sh" "$1" && ! grep -q -- "--scope" "$1"' _ "$calls" "$inst" "$base"
expect "start mounts the document-files overlay over the golden copy" grep -q "^mount -t overlay stage-instance-one -o lowerdir=$golden/v-1/document-files,upperdir=$inst/one/runtime/stage-instance/upper,workdir=$inst/one/runtime/stage-instance/work $inst/one/datastore/database/document-files" "$calls"
si start one
expect "a running instance is not started twice" bash -c '[ '"$rc"' -eq 1 ] && grep -q "already active" <<< "$1"' _ "$out"
echo candidate-build > "$inst/one/runtime/index/app"
si create two "$cand"
expect "an instance's own builds never reach a later instance: it starts from the base's again" bash -c '[ "$(cat "$1/two/runtime/index/app")" = base-build ] && [ "$(cat "$2/runtime/index/app")" = base-build ]' _ "$inst" "$base"
STAGE_INSTANCE_WARM=0 si create cold "$cand"
expect "STAGE_INSTANCE_WARM=0 starts without builds and frontend dependencies" bash -c '[ '"$rc"' -eq 0 ] && ! [ -e "$1/runtime/index" ] && ! [ -e "$1/runtime/vue" ]' _ "$inst/cold"
rm -rf "$inst/cold"
flock -x "$STAGE_RELEASE_LOCK" sleep 3 &
sleep 0.5
STAGE_DEPLOY_LOCK_WAIT=1 si create held "$cand"
expect "create waits for a deployment that holds the host lock, then fails and leaves nothing" bash -c '[ '"$rc"' -eq 1 ] && grep -q "a deployment held the host lock" <<< "$1" && ! [ -e "$2" ]' _ "$out" "$inst/held"
wait
flock -s "$STAGE_RELEASE_LOCK" sleep 2 &
sleep 0.5
STAGE_DEPLOY_LOCK_WAIT=1 si create shared "$cand"
expect "two creates hold the host lock together" bash -c '[ '"$rc"' -eq 0 ] && [ -d "$1" ]' _ "$inst/shared"
wait
rm -rf "$inst/shared"
STAGE_INSTANCE_CAP=1 si start two
expect "the cap refuses a further start with exit 4 and says so" bash -c '[ '"$rc"' -eq 4 ] && grep -q "the cap is 1" <<< "$1" && ! [ -e "$2/units/stage-instance-two.service" ]' _ "$out" "$scratch"

: > "$calls"
out=$(cd "$cand" && bash "$TOOLING/stage-reload.sh" "$inst/one" 2>&1); rc=$?
expect "stage-reload's full restart of a dynamic instance restarts its unit, not restart.sh" bash -c '[ '"$rc"' -eq 0 ] && grep -q "^stage-reload: FULL restart" <<< "$1" && [ "$(cut -d" " -f1,2 "$2" | paste -sd "|" -)" = "systemctl stop|umount '"$inst"'/one/datastore/database/document-files|mount -t|systemd-run --unit=stage-instance-one.service|ready.sh --wait" ]' _ "$out" "$calls"

mkdir -p "$inst/devpanel-check-x"
si destroy devpanel-check-x
expect "a directory without the marker is never destroyed" bash -c '[ '"$rc"' -eq 1 ] && [ -d "$1" ]' _ "$inst/devpanel-check-x"
si stop one
expect "stop ends the unit and the overlay, the directory stays" bash -c '[ '"$rc"' -eq 0 ] && ! [ -e "$1/units/stage-instance-one.service" ] && ! [ -e "$2/one/runtime/stage-instance/mounted" ] && [ -d "$2/one" ]' _ "$scratch" "$inst"

## gc: `one` stopped 20 minutes after creation, `two` created just now and never started, `three` running and
## 13 hours old, `four` running and young.
si create three "$cand"; si start three; si create four "$cand"; si start four
age one 1200; age three 46800
mkdir "$golden/v-0"; touch -d '3 days ago' "$golden/v-0"
si gc
expect "gc removes the stopped and the old instance, keeps the young ones and foreign directories" bash -c '[ '"$rc"' -eq 0 ] && grep -q "removed 2, kept 2" <<< "$1" && ! [ -e "$2/one" ] && ! [ -e "$2/three" ] && [ -d "$2/two" ] && [ -d "$2/four" ] && [ -d "$2/devpanel-check-x" ] && ! [ -e "$3/units/stage-instance-three.service" ]' _ "$out" "$inst" "$scratch"
si destroy four
expect "destroy stops the unit and removes the directory" bash -c '[ '"$rc"' -eq 0 ] && ! [ -e "$1/four" ] && ! [ -e "$2/units/stage-instance-four.service" ]' _ "$inst" "$scratch"
si list
expect "list names what is left" bash -c '[ "$(cut -f1,2 <<< "$1")" = "two	inactive" ]' _ "$out"

## A deployment and the instances. Here `two` exists, created just now and never started.
## <wait> <destroy> [command run in the same shell after a successful drain]: as the deploy script sources it.
guard() { out=$(wait_s=$1 destroy=$2 after=${3:-:} bash -c 'source "$0/stage-deploy-guard.sh"; bp_stage_drain "$0" "$wait_s" "$destroy" || exit 1; eval "$after"' "$TOOLING" 2>&1); rc=$?; }
out=$(STAGE_INSTANCES_ROOT=$scratch/absent STAGE_CHANGE_LOCK=$scratch/absent.lock bash -c 'source "$0/stage-deploy-guard.sh"; bp_stage_drain "$0" - 0' "$TOOLING" 2>&1); rc=$?
expect "a host without an instances root: the guard does nothing, prints nothing, makes no lock and no root" bash -c '[ '"$rc"' -eq 0 ] && [ -z "$1" ] && ! [ -e "$2/absent" ] && ! [ -e "$2/absent.lock" ]' _ "$out" "$scratch"
guard 1 0
expect "an instance created a moment ago and not started yet holds a deployment back" bash -c '[ '"$rc"' -eq 1 ] && grep -q "^Deployment refused" <<< "$1" && grep -Pq "^  two\tcreated [0-9]+ s ago, not started yet" <<< "$1"' _ "$out"
si start two
guard 1 0
expect "a running instance holds a deployment back: refused after the wait, naming it and the override" bash -c '[ '"$rc"' -eq 1 ] && grep -Pq "^  two\tactive\t" <<< "$1" && grep -q -- "--destroy-instances" <<< "$1" && [ -e "$2/units/stage-instance-two.service" ]' _ "$out" "$scratch"
si restart two
expect "after a refused deployment an instance still restarts" test "$rc" -eq 0
( sleep 2; bash "$TOOLING/stage-instance.sh" stop two > /dev/null 2>&1 ) &
si create late "$cand"; age late 1200
guard 30 0 'rm "$STAGE_INSTANCES_ROOT/late/runtime/stage-instance/stale"; bash "$0/stage-instance.sh" start late; echo "start rc=$?"'
wait
expect "a deployment goes on once the last instance ended, and until it ends no instance starts (exit 5)" bash -c '[ '"$rc"' -eq 0 ] && grep -q "waiting up to 30 s" <<< "$1" && grep -q "none in use" <<< "$1" && grep -q "a deployment is replacing the dependencies" <<< "$1" && grep -q "start rc=5" <<< "$1"' _ "$out"
si destroy late
si start two
expect "an instance that was stopped while the dependencies were replaced is stale: start refuses it with exit 6" bash -c '[ '"$rc"' -eq 6 ] && grep -q "destroy it and create it again" <<< "$1"' _ "$out"
si destroy two; si create two "$cand"; si start two
expect "a new instance starts once the deployment ended" test "$rc" -eq 0
guard - 1
expect "the operator's override destroys the instances at once and the deployment goes on" bash -c '[ '"$rc"' -eq 0 ] && grep -q "destroying two" <<< "$1" && ! [ -e "$2/two" ] && ! [ -e "$3/units/stage-instance-two.service" ]' _ "$out" "$inst" "$scratch"
si create two "$cand"; age two 1200
guard 1 0
expect "an instance that never started and is past the grace does not hold a deployment back" test "$rc" -eq 0
si destroy two
## A deployment in several sessions: the holder keeps both locks while its input is open.
si create two "$cand"; age two 1200
mkfifo "$scratch/hold.in"
bash "$TOOLING/stage-deploy-hold.sh" - 0 < "$scratch/hold.in" > "$scratch/hold.out" 2>&1 &
exec 5> "$scratch/hold.in"
for _ in 1 2 3 4 5 6 7 8 9 10; do grep -q '^stage-deploy-hold: held$' "$scratch/hold.out" && break; sleep 0.5; done
STAGE_DEPLOY_LOCK_WAIT=1 si create during "$cand"; created=$rc
rm "$inst/two/runtime/stage-instance/stale"; si start two; started=$rc
exec 5>&-; wait
si create after "$cand"
expect "stage-deploy-hold.sh keeps the deployment lock and the change lock until its input closes" bash -c '[ "$1" -eq 1 ] && [ "$2" -eq 5 ] && [ '"$rc"' -eq 0 ] && grep -q "^stage-deploy-hold: held\$" "$3/hold.out"' _ "$created" "$started" "$scratch"
si destroy two; si destroy after; rm -f "$scratch/hold.in" "$scratch/hold.out"
expect "deploy-release.sh and rollback-release.sh drain the instances before they stop the service" bash -c 'order() { awk -v a="$2" -v b="$3" "index(\$0, a) && !x { x = NR } index(\$0, b) && !y { y = NR } END { exit !(x && y && x < y) }" "$0/$1"; }; order deploy-release.sh "bp_stage_drain \"\$candidate/image/@boilerplate/tooling\"" "systemctl stop project.service" && order rollback-release.sh "bp_stage_drain " "systemctl stop project.service"' "$TOOLING"
## ssh joins the remote arguments with spaces: an empty one vanishes and every later one shifts ($8 unbound).
expect "deploy-release.sh hands the remote part no argument that can be empty" bash -c 'grep -q "^INSTANCES_WAIT=-\$" "$0/deploy-release.sh" && grep -q "^DESTROY_INSTANCES=0\$" "$0/deploy-release.sh" && grep -Fq "\$INSTANCES_WAIT =~ ^(-|[0-9]+)\$" "$0/deploy-release.sh"' "$TOOLING"
expect "quick-deploy.sh waits for no instance, and all three keep refusing at once where there is no instances root" bash -c '! grep -q bp_stage_drain "$0/quick-deploy.sh" && [ "$(cat "$0/deploy-release.sh" "$0/quick-deploy.sh" | grep -c "^flock -n 9 || { \[\[ -d /srv/stage-instances \]\] && flock -w 60 9; } || ")" -eq 2 ] && grep -q "^flock -n 9 || { echo .Another host deployment is active" "$0/rollback-release.sh"' "$TOOLING"

## A run's changed dependencies installed on the stage (sync-deps). The service and the install are stubs.
printf '#!/bin/bash\necho "base $(basename "$0") $*" >> "%s"\n' "$calls" > "$bin/base-stop"; cp "$bin/base-stop" "$bin/base-start"
printf '#!/bin/bash\nshift; echo "install $*" >> "%s"\nif [ -e "%s/install-fails" ]; then rm "%s/install-fails"; exit 1; fi\n' "$calls" "$scratch" "$scratch" > "$bin/install"
chmod +x "$bin"/*
export STAGE_SYNC_BASE_STOP=$bin/base-stop STAGE_SYNC_BASE_START=$bin/base-start STAGE_SYNC_INSTALL=$bin/install
si create live "$cand"; si start live
echo '{"dependencies":{"tiny":"1.0.0"}}' > "$cand/probe-modules/a/package.json"
: > "$scratch/changed.txt"
si sync-deps "$cand" --owner run-1 --changed "$scratch/changed.txt"
expect "a manifest the candidate did not change itself is never installed: the base moved ahead (exit 3), nothing touched" bash -c '[ '"$rc"' -eq 3 ] && grep -q "Start the run again from the current base" <<< "$1" && grep -q "\"dependencies\":{}" "$2/probe-modules/a/package.json" && ! [ -e "$2/runtime/stage-sync" ] && [ -e "$3/units/stage-instance-live.service" ] && [ "$(tail -n 1 <<< "$1")" = "$4" ]' _ "$out" "$base" "$scratch" "$(sl sync '"run-1"' 3 '[]' '[]')"
echo probe-modules/a/package.json > "$scratch/changed.txt"
touch "$scratch/install-fails"; : > "$calls"
si sync-deps "$cand" --owner run-1 --changed "$scratch/changed.txt"
expect "a failed install puts the previous manifests back, installs them and starts the base again (exit 1)" bash -c '[ '"$rc"' -eq 1 ] && grep -q "the install failed; the previous dependencies are installed again" <<< "$1" && grep -q "\"dependencies\":{}" "$2/probe-modules/a/package.json" && ! [ -e "$2/runtime/stage-sync" ] && [ "$(grep -c "^install probe-modules/a/package.json" "$3")" -eq 2 ] && tail -1 "$3" | grep -q "^base base-start" && [ "$(tail -n 1 <<< "$1")" = "$4" ]' _ "$out" "$base" "$calls" "$(sl sync '"run-1"' 1 '["live"]' '["live"]')"
: > "$calls"
si create live2 "$cand" 2> /dev/null; si destroy live; cp "$base/probe-modules/a/package.json" "$scratch/own.json"
echo '{"dependencies":{}}' > "$cand/probe-modules/a/package.json"; si create live "$cand"; si start live
echo '{"dependencies":{"tiny":"1.0.0"}}' > "$cand/probe-modules/a/package.json"
si sync-deps "$cand" --owner run-1 --changed "$scratch/changed.txt"
expect "sync-deps installs the candidate's manifest on the base between a stop and a start, and records whose it is" bash -c '[ '"$rc"' -eq 0 ] && grep -q tiny "$2/probe-modules/a/package.json" && cmp -s "$2/runtime/stage-sync/own/probe-modules/a/package.json" "$4" && grep -qx "owner=run-1" "$2/runtime/stage-sync/marker" && grep -q "^file=[0-9a-f]\{64\} probe-modules/a/package.json$" "$2/runtime/stage-sync/marker" && [ "$(grep "^base\|^install" "$3" | cut -d" " -f1,2 | paste -sd "|" -)" = "base base-stop|install probe-modules/a/package.json|base base-start" ] && [ "$(tail -n 1 <<< "$1")" = "$5" ]' _ "$out" "$base" "$calls" "$scratch/own.json" "$(sl sync '"run-1"' 0 '["live"]' '["live"]')"
expect "a running instance is stopped and stale after a sync: its code was checked against the replaced manifests" bash -c '! [ -e "$1/units/stage-instance-live.service" ] && [ -f "$2/live/runtime/stage-instance/stale" ]' _ "$scratch" "$inst"
si sync-deps --status
expect "sync-deps --status prints the marker and no final JSON line" bash -c '[ '"$rc"' -eq 0 ] && grep -qx "owner=run-1" <<< "$1" && ! grep -q "\"event\"" <<< "$1"' _ "$out"
si start live
expect "the stale instance is refused with exit 6" test "$rc" -eq 6
si destroy live; si create synced "$cand"
expect "the syncing run's candidate now makes an instance" test "$rc" -eq 0
si destroy synced
echo '{"dependencies":{"other":"2.0.0"}}' > "$cand/probe-modules/a/package.json"
si sync-deps "$cand" --owner run-2 --all
echo '{"dependencies":{"tiny":"1.0.0"}}' > "$cand/probe-modules/a/package.json"
expect "while one run's dependencies are installed another owner's sync is refused naming it (exit 7)" bash -c '[ '"$rc"' -eq 7 ] && grep -q "dependencies of run-1 are installed" <<< "$1" && [ "$(tail -n 1 <<< "$1")" = "$2" ]' _ "$out" "$(sl sync '"run-2"' 7 '[]' '[]')"
mkdir -p "$scratch/image/probe-modules/a"; cp "$scratch/own.json" "$scratch/image/probe-modules/a/package.json"
out=$(bash -c 'source "$0/stage-deploy-guard.sh"; bp_stage_sync_same "$1" "$2"' "$TOOLING" "$base" "$scratch/image" 2>&1); rc=$?
expect "a deployment that brings other manifests than the synced ones is told so" bash -c '[ '"$rc"' -eq 1 ] && [ "$1" = probe-modules/a/package.json ]' _ "$out"
cp "$cand/probe-modules/a/package.json" "$scratch/image/probe-modules/a/package.json"
out=$(bash -c 'source "$0/stage-deploy-guard.sh"; bp_stage_sync_same "$1" "$2" && bp_stage_sync_clear "$1" && bp_stage_sync_same "$1" "$2"' "$TOOLING" "$base" "$scratch/image" 2>&1); rc=$?
expect "a deployment that brings exactly the synced manifests clears the marker" bash -c '[ '"$rc"' -eq 0 ] && ! [ -e "$1/runtime/stage-sync" ]' _ "$base"
cp "$scratch/own.json" "$base/probe-modules/a/package.json"
si sync-deps "$cand" --owner run-1 --all; si create rv "$cand"; si start rv; : > "$calls"
si sync-deps --revert --owner run-2
expect "a revert by another owner is refused (exit 7) and disturbs nothing" bash -c '[ '"$rc"' -eq 7 ] && grep -q tiny "$1/probe-modules/a/package.json" && [ "$(tail -n 1 <<< "$2")" = "$3" ]' _ "$base" "$out" "$(sl revert '"run-2"' 7 '[]' '[]')"
si sync-deps --revert --owner run-1
expect "sync-deps --revert puts the base's own manifests back, installs them and removes the marker" bash -c '[ '"$rc"' -eq 0 ] && cmp -s "$1/probe-modules/a/package.json" "$3" && ! [ -e "$1/runtime/stage-sync" ] && [ "$(grep "^base\|^install" "$2" | cut -d" " -f1,2 | paste -sd "|" -)" = "base base-stop|install probe-modules/a/package.json|base base-start" ] && [ "$(tail -n 1 <<< "$4")" = "$5" ]' _ "$base" "$calls" "$scratch/own.json" "$out" "$(sl revert '"run-1"' 0 '["rv"]' '["rv"]')"
si sync-deps --revert
expect "a revert with nothing synced does nothing" bash -c '[ '"$rc"' -eq 0 ] && grep -q "nothing to revert" <<< "$1" && [ "$(tail -n 1 <<< "$1")" = "$2" ]' _ "$out" "$(sl revert null 0 '[]' '[]')"
expect "quick-deploy.sh asks about a dependency sync before its own sync, and both deployments clear it" bash -c 'awk "/bp_stage_sync_same/ && !a { a = NR } /^backup=/ && !b { b = NR } END { exit !(a && b && a < b) }" "$0/quick-deploy.sh" && grep -q "^bp_stage_sync_clear" "$0/quick-deploy.sh" && grep -q "^bp_stage_sync_clear" "$0/deploy-release.sh"' "$TOOLING"
si destroy rv; cp "$scratch/own.json" "$cand/probe-modules/a/package.json"; rm -rf "$scratch/image" "$scratch/own.json" "$scratch/changed.txt"
## The application's frontend manifest only in the candidate: carried and compared as a release carries it.
mkdir "$cand/frontend"; echo '{"lockfileVersion":3}' > "$cand/frontend/package-lock.json"; si create fe "$cand"
expect "a lone frontend lock is a leftover: not compared, not copied" bash -c '[ '"$rc"' -eq 0 ] && ! [ -e "$1/fe/frontend" ]' _ "$inst"
si destroy fe; echo '{"name":"app"}' > "$cand/frontend/package.json"; si create fe "$cand"
expect "a frontend manifest the base lacks is compared: create refuses with exit 3 naming it and its lock" bash -c '[ '"$rc"' -eq 3 ] && grep -qx "  frontend/package.json" <<< "$1" && grep -qx "  frontend/package-lock.json" <<< "$1" && ! [ -e "$2/fe" ]' _ "$out" "$inst"
printf 'frontend/package.json\nfrontend/package-lock.json\n' > "$scratch/changed.txt"; : > "$calls"; si sync-deps "$cand" --owner run-3 --changed "$scratch/changed.txt"
expect "sync-deps installs it on a base without frontend/" bash -c '[ '"$rc"' -eq 0 ] && cmp -s "$1/frontend/package.json" "$2/frontend/package.json" && grep -qx "install frontend/package-lock.json frontend/package.json" "$3"' _ "$base" "$cand" "$calls"
si create fe "$cand"
expect "then the instance holds the candidate's frontend manifest and lock" bash -c '[ '"$rc"' -eq 0 ] && cmp -s "$1/fe/frontend/package.json" "$2/frontend/package.json" && cmp -s "$1/fe/frontend/package-lock.json" "$2/frontend/package-lock.json"' _ "$inst" "$cand"
si destroy fe; si sync-deps --revert --owner run-3
expect "the revert leaves the base without frontend/" bash -c '[ '"$rc"' -eq 0 ] && ! [ -e "$1/frontend" ]' _ "$base"
rm -rf "$cand/frontend" "$scratch/changed.txt"

out=$(bash "$TOOLING/stage-golden.sh" verify 2>&1); rc=$?
expect "the golden copy matches its identity" test "$rc" -eq 0
out=$(bash "$TOOLING/stage-golden.sh" prune 2>&1); rc=$?
expect "prune removes a superseded version nobody uses and keeps the current one" bash -c '[ '"$rc"' -eq 0 ] && ! [ -e "$1/v-0" ] && [ -d "$1/v-1" ]' _ "$golden"
echo tampered >> "$golden/v-1/document-files/a.txt"
out=$(bash "$TOOLING/stage-golden.sh" verify 2>&1); rc=$?
expect "a changed golden copy fails verification" test "$rc" -eq 1

chmod -R u+w "$golden"
rm -rf "${scratch:?}"/{base,candidate,golden,bin,instances,units,calls.log,release.lock,change.lock}
[ "$failed" -eq 0 ] && echo "stage-instance checks passed"
exit "$failed"
