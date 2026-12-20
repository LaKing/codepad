#!/bin/bash
## stage-instance.sh's create step: builds one dynamic instance from a candidate tree, the base instance's
## prepared dependencies and the golden copy. Starts nothing.
##   bash @boilerplate/tooling/stage-instance-create.sh <name> <candidate-dir>
## What the instance gets, under $STAGE_INSTANCES_ROOT/<name> (owned by codepad, 0700):
##   code            its OWN copy of the candidate (collections and root files; never node_modules, runtime,
##                   datastore, config, secrets, .env or .git of the candidate)
##   node_modules    SHARED: a symlink per module to the base instance's prepared tree. Safe because the unit
##                   binds those trees read-only, Node runs with --preserve-symlinks (starter.sh) so resolution
##                   stays inside the instance, and create refuses (exit 3) a candidate whose package.json,
##                   package-lock.json, npm.sh, dnf.sh or node-version differs from the base's: such a
##                   candidate needs an install, which is the full drive's job, not a warm instance's.
##   preserved paths SHARED the same way: the host artifacts deployment-scope.json names
##                   (preservedCollectionPaths), when the base has them.
##   database        its OWN copy of the golden copy's MongoDB files. They hold no users, so the first start
##                   creates this instance's own credential (mongodb/credentials.mjs, localhost exception).
##   document files  the golden copy's, copy-on-write: an overlay stage-instance.sh mounts at start.
##   config          only what is bound to the data (the golden copy's instance/config, today db-ipconfig.json),
##                   the base's MongoDB cache budget, and selftest-runner.json with the boot run off.
##   .env            only the golden copy's instance/env (HEXHASH_HOSTNAME: the id namespace of the data).
##   secrets         EMPTY, as in devpanel's full test drive: an ephemeral instance creates its own session and
##                   database secrets and has no provider, mail or MCP credential.
##   runtime         its own. runtime/vue starts as a copy of the base's (the prepared frontend dependencies)
##                   and runtime/index as a copy of the base's frontend builds, so the builder rebuilds only
##                   what the candidate changed: its fingerprints and output manifests decide
##                   (@vue-modules/vite). STAGE_INSTANCE_WARM=0 skips both.
## The whole of it runs under the host's deployment lock, shared: a deployment rewrites what is read here.
## Exit codes: 0 created, 1 failure, 2 usage, 3 the candidate needs a dependency install.
set -euo pipefail
TOOLING=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
source "$TOOLING/stage-instance-lib.sh"
name=${1:?usage: stage-instance-create.sh <name> <candidate-dir>}
candidate=${2:?usage: stage-instance-create.sh <name> <candidate-dir>}
need_root
valid_name "$name"
candidate=$(cd "$candidate" && pwd)
framework=$(framework_version "$candidate")
[ -n "$framework" ] || die "$candidate is not a Boilerplate tree: its @boilerplate/version cannot be read" 2
base=$(stage_base)
golden=$(stage_golden_current)
root=$(instance_root "$name")
[ ! -e "$root" ] || die "$root exists already: destroy it first or choose another name"
case "$candidate/" in "$base"/*) die "the candidate must not be the base instance" 2 ;; esac
owner=()
[ "$(id -u)" -ne 0 ] || owner=(--chown="$STAGE_USER:$STAGE_USER")
own() { [ "$(id -u)" -ne 0 ] || chown "$@"; }
host_lock "$STAGE_RELEASE_LOCK" 7 shared "$STAGE_DEPLOY_LOCK_WAIT" || die "a deployment held the host lock ($STAGE_RELEASE_LOCK) for $STAGE_DEPLOY_LOCK_WAIT s; no instance was created"

## Dependency manifests must be the base's own, byte for byte: the shared node_modules were prepared from them
## (manifest_differences, stage-instance-lib.sh, which also says what is left out of the comparison).
mapfile -t undeployed < <(undeployed_tops "$candidate" "$base")
mapfile -t changed < <(manifest_differences "$candidate" "$base")
if [ ${#changed[@]} -gt 0 ]
then
    echo "stage-instance: the candidate's dependency manifests differ from the base instance's ($base):" >&2
    printf '  %s\n' "${changed[@]}" >&2
    echo "stage-instance: an instance shares the base's prepared dependencies; a candidate that changed these itself gets them installed on the stage with: stage-instance.sh sync-deps" >&2
    exit 3
fi

mkdir -p "$STAGE_INSTANCES_ROOT"
mkdir -m 700 "$root"
state=$root/runtime/stage-instance
## The marker comes first: from here on destroy and gc recognise the directory, also after a create that died.
printf 'name=%s\nunit=%s\nbase=%s\ngolden=%s\ncandidate=%s\nframework=%s\ncreated=%s\n' "$name" "$(unit_of "$name")" "$base" "$golden" "$candidate" "$framework" "$(date +%s)" > "$(stage_instance_marker "$root")"
leftovers=()
for top in "${undeployed[@]}"; do leftovers+=(--exclude "/$top"); done
rsync -a "${owner[@]}" --exclude node_modules --exclude /runtime --exclude /datastore --exclude /config --exclude /secrets --exclude /.env --exclude /.git --exclude /project.log --exclude /.stage-instance "${leftovers[@]}" "$candidate/" "$root/"
mkdir -p "$state/upper" "$state/work" "$root/datastore/mongodb" "$root/datastore/database/document-files" "$root/datastore/maildir" "$root/runtime/temporary"
mkdir -m 700 "$root/config" "$root/secrets"

## Shared, read-only parts of the base. The list is what start binds into the unit.
: > "$state/shared.list"
share()
{
    local rel=$1
    [ -e "$base/$rel" ] || return 0
    [ -d "$root/$(dirname "$rel")" ] || return 0
    [ ! -e "$root/$rel" ] && [ ! -L "$root/$rel" ] || return 0
    ln -s "$base/$rel" "$root/$rel"
    printf '%s\n' "$base/$rel" >> "$state/shared.list"
}
while IFS= read -r rel; do share "${rel#./}"; done < <(cd "$base" && find . \( -path ./runtime -o -path ./datastore -o -path ./config -o -path ./secrets \) -prune -o -name node_modules -prune -print)
if [ -f "$candidate/deployment-scope.json" ]
then
    while IFS= read -r rel; do [ -z "$rel" ] || share "$rel"; done < <(sed -n '/"preservedCollectionPaths"/,/\]/p' "$candidate/deployment-scope.json" | grep -o '"[^"]*"' | tr -d '"' | grep -v '^preservedCollectionPaths$' || true)
fi

cp -a "$golden/mongodb/data" "$root/datastore/mongodb/data"
## The golden copy's files are read-only on purpose; the instance's mongod writes its own.
chmod -R u+w "$root/datastore/mongodb/data"
if [ -d "$golden/instance/config" ]; then cp -a "$golden/instance/config/." "$root/config/"; fi
if [ -f "$golden/instance/env" ]; then cp "$golden/instance/env" "$root/.env"; chmod 600 "$root/.env"; fi
if [ -f "$base/config/mongodb.json" ]; then cp "$base/config/mongodb.json" "$root/config/mongodb.json"; fi
## No boot selftest run: the caller asks for the selftests it wants, and the CLI must be free at once.
## concurrency is named because the loader refuses the whole file without it, which would leave the run on.
printf '{\n    "concurrency": %s,\n    "boot": false\n}\n' "${STAGE_INSTANCE_SELFTEST_CONCURRENCY:-3}" > "$root/config/selftest-runner.json"
chmod 600 "$root/config/"*
if [ "${STAGE_INSTANCE_WARM:-1}" = 1 ]
then
    ## runtime/vue holds the prepared frontend dependencies (the manifest check above covers their lock).
    if [ -d "$base/runtime/vue" ]; then cp -a "$base/runtime/vue" "$root/runtime/vue"; fi
    ## The base's builds, never another instance's: the base runs deployed, trusted code, while an instance runs
    ## a candidate, and a cache taken from one would hand its output to every later run. They are current after
    ## every deployment, so nothing has to refresh a separate cache. A build the base is replacing right now is
    ## copied half; the builder then finds its output manifest unmet and rebuilds that one.
    if [ -d "$base/runtime/index" ]; then rsync -a --exclude '*.building' --exclude '*.previous' "$base/runtime/index/" "$root/runtime/index/"; fi
fi
own -R "$STAGE_USER:$STAGE_USER" "$root"
echo "stage-instance: created $name at $root from $candidate (golden $(basename "$golden"), $(wc -l < "$state/shared.list") shared read-only paths)"
