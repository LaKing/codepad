#!/bin/bash
## Sourced by stage-instance.sh, stage-instance-create.sh and stage-golden.sh: where the three things of a stage
## host live, and the guards every destructive step goes through.
##   base instance    STAGE_BASE            the installed deployment people work on; only ever read here
##   golden copy      STAGE_GOLDEN_ROOT     /srv/stage-golden/<base name>/v-<stamp>, `current` names the newest
##   dynamic instances STAGE_INSTANCES_ROOT /srv/stage-instances/<name>, one transient unit each
## Decision: the golden root is 0700 root. Its document files keep codepad's ownership (the overlay's copy-up
## checks the caller against the lower file's owner and mode), so the directory above them is what keeps an
## instance, or anyone else, from writing the copy by path.
## The STAGE_* variables below are the configuration; test-stage-instance.sh points them at a scratch tree and
## at stub commands.
TOOLING=${TOOLING:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)}
source "$TOOLING/stage-enter.sh"

STAGE_INSTANCES_ROOT=${STAGE_INSTANCES_ROOT:-/srv/stage-instances}
STAGE_SYSTEMCTL=${STAGE_SYSTEMCTL:-systemctl}
STAGE_SYSTEMD_RUN=${STAGE_SYSTEMD_RUN:-systemd-run}
STAGE_MOUNT=${STAGE_MOUNT:-mount}
STAGE_UMOUNT=${STAGE_UMOUNT:-umount}
STAGE_USER=${STAGE_USER:-codepad}
## Measured on devstage.d250.hu (2026-11-10): one instance is about 6 GB resident in 12 processes. Four at
## MemoryMax fit beside the base instance in the host's free memory; a fifth would not.
STAGE_INSTANCE_CAP=${STAGE_INSTANCE_CAP:-4}
STAGE_INSTANCE_MEMORY_HIGH=${STAGE_INSTANCE_MEMORY_HIGH:-10G}
STAGE_INSTANCE_MEMORY_MAX=${STAGE_INSTANCE_MEMORY_MAX:-12G}
## Half the host's CPUs, the installed unit's own rule (service-control.md): a boot is CPU-bound for its first
## minutes (twelve processes, the Vite builds), and at 800% it was throttled for 107 of 207 s on devstage.
STAGE_INSTANCE_CPU_QUOTA=${STAGE_INSTANCE_CPU_QUOTA:-$(( $(nproc) * 50 ))%}
## The unit stops itself after this long: an instance whose run died is not left consuming memory until a gc.
STAGE_INSTANCE_LIFETIME=${STAGE_INSTANCE_LIFETIME:-4h}
## The host's deployment lock. A deployment holds it exclusively from its first check to its last (deploy-release.sh,
## quick-deploy.sh); create holds it shared, because it reads what a deployment rewrites: the base's manifests,
## prepared dependencies, runtime/vue and runtime/index.
STAGE_RELEASE_LOCK=${STAGE_RELEASE_LOCK:-/run/lock/boilerplate-release.lock}
## Held exclusively by a deployment while it replaces what RUNNING instances share with the base (stage-deploy-guard.sh):
## start asks it, so no unit comes up on dependencies that are being reinstalled.
STAGE_CHANGE_LOCK=${STAGE_CHANGE_LOCK:-/run/lock/boilerplate-stage-change.lock}
## How long create waits for a deployment to end. A deployment may itself wait 15 minutes for instances.
STAGE_DEPLOY_LOCK_WAIT=${STAGE_DEPLOY_LOCK_WAIT:-900}
## An instance between create and its first start has no unit yet: gc leaves it alone this long, and a
## deployment counts it as in use.
STAGE_INSTANCE_GRACE=${STAGE_INSTANCE_GRACE:-600}
export STAGE_SYSTEMCTL

## The framework version a tree carries, empty when it is not a Boilerplate tree. Read, not tested for existence:
## the base and a candidate are inputs here, nothing is written into them, so this is no project-root guard
## (@boilerplate/project-root.sh is that, for scripts that write into the directory they judge).
framework_version()
{
    cat "$1/@boilerplate/version" 2> /dev/null || true
}

die()
{
    echo "stage-instance: $1" >&2
    exit "${2:-1}"
}

need_root()
{
    [ "$(id -u)" -eq 0 ] || [ -n "${STAGE_UNPRIVILEGED_TEST:-}" ] || die "run as root: units, namespaces and mounts are created here"
}

## The base instance: named, or the tree this script stands in when that is a deployment and not a dynamic
## instance or a candidate (a candidate has no datastore).
stage_base()
{
    local base=${STAGE_BASE:-}
    if [ -z "$base" ]
    then
        base=$(cd "$TOOLING/../.." && pwd)
        if stage_is_dynamic "$base" || [ ! -d "$base/datastore/mongodb" ]
        then
            die "name the base instance: STAGE_BASE=<deployment root> (this script stands in $base, which is not one)"
        fi
    fi
    [ -n "$(framework_version "$base")" ] || die "$base is not a Boilerplate instance: its @boilerplate/version cannot be read"
    printf '%s' "$base"
}

stage_golden_root()
{
    printf '%s' "${STAGE_GOLDEN_ROOT:-/srv/stage-golden/$(basename "$(stage_base)")}"
}

## The golden version `current` names, as an absolute path; fails when there is none or it is incomplete.
stage_golden_current()
{
    local root version
    root=$(stage_golden_root)
    version=$(readlink "$root/current" 2> /dev/null) || die "no golden copy: $root/current is missing (stage-golden.sh make)"
    [ -f "$root/$version/identity.json" ] || die "golden copy $root/$version has no identity.json: it was not completed"
    printf '%s/%s' "$root" "$version"
}

valid_name()
{
    [[ "$1" =~ ^[a-z0-9][a-z0-9-]{0,39}$ ]] || die "an instance name is 1-40 characters of a-z, 0-9 and -, got '$1'" 2
}

instance_root()
{
    printf '%s/%s' "$STAGE_INSTANCES_ROOT" "$1"
}

unit_of()
{
    printf 'stage-instance-%s.service' "$1"
}

## active | activating | deactivating | failed | inactive (also for a unit systemd no longer knows).
unit_state()
{
    local state
    state=$("$STAGE_SYSTEMCTL" show -p ActiveState --value -- "$(unit_of "$1")" 2> /dev/null || true)
    printf '%s' "${state:-inactive}"
}

unit_live()
{
    case "$(unit_state "$1")" in
        active|activating|deactivating) return 0 ;;
        *) return 1 ;;
    esac
}

## The directory is this tool's to remove only when it is a real directory directly under the instances root
## and carries the marker create wrote. /srv/devpanel-check-*, the base and the golden copy can never match.
owned_instance()
{
    local root
    root=$(instance_root "$1")
    [ -d "$root" ] && [ ! -L "$root" ] && [ -f "$(stage_instance_marker "$root")" ] && [ "$(stage_instance_field "$root" name)" = "$1" ]
}

instance_names()
{
    local entry
    [ -d "$STAGE_INSTANCES_ROOT" ] || return 0
    for entry in "$STAGE_INSTANCES_ROOT"/*/
    do
        [ -f "${entry}.stage-instance" ] && basename "$entry"
    done
    return 0
}

## One lock for what counts or removes instances (start's cap, destroy, gc): two starts must not both see room.
## Taken once per process: restart holds it across its stop and start, so nobody sees the instance without a unit.
stage_lock()
{
    [ -z "${stage_lock_held:-}" ] || return 0
    mkdir -p "$STAGE_INSTANCES_ROOT"
    exec 6> "$STAGE_INSTANCES_ROOT/.lock"
    flock -w 120 6 || die "another stage-instance operation holds $STAGE_INSTANCES_ROOT/.lock for more than 120 s"
    stage_lock_held=1
}

## <lock-file> <fd> <shared|exclusive> <seconds>: opens the file for reading on the descriptor (a lock needs no
## write access, and the file may be another account's) and waits that long for the lock.
host_lock()
{
    local file=$1 fd=$2 mode=-s
    [ "$3" = shared ] || mode=-x
    [ -e "$file" ] || : > "$file"
    eval "exec $fd< \"\$file\""
    flock "$mode" -w "$4" "$fd"
}

## One line per instance a deployment must not pull the shared dependencies from under: a live unit, or one
## created within the grace and never started (its run is about to start it).
instances_in_use()
{
    local name root created age
    for name in $(instance_names)
    do
        root=$(instance_root "$name")
        if unit_live "$name"
        then
            printf '%s\t%s\t%s\n' "$name" "$(unit_state "$name")" "$(stage_instance_field "$root" candidate)"
            continue
        fi
        created=$(stage_instance_field "$root" created); age=$(( $(date +%s) - ${created:-0} ))
        if [ ! -e "$root/runtime/stage-instance/started" ] && [ "$age" -lt "$STAGE_INSTANCE_GRACE" ]
        then
            printf '%s\tcreated %s s ago, not started yet\t%s\n' "$name" "$age" "$(stage_instance_field "$root" candidate)"
        fi
    done
}

overlay_point()
{
    printf '%s/datastore/database/document-files' "$(instance_root "$1")"
}

overlay_mounted()
{
    if [ -n "${STAGE_UNPRIVILEGED_TEST:-}" ]; then [ -e "$(instance_root "$1")/runtime/stage-instance/mounted" ]; return; fi
    mountpoint -q "$(overlay_point "$1")"
}

## The document files: the golden copy's below, the instance's own writes above. Mounted in the host namespace
## by root because a unit cannot mount for itself; the unit's bind of the instance root carries it in.
overlay_mount()
{
    local root golden
    root=$(instance_root "$1")
    golden=$(stage_instance_field "$root" golden)
    [ -d "$golden/document-files" ] || return 0
    overlay_mounted "$1" && return 0
    "$STAGE_MOUNT" -t overlay "stage-instance-$1" -o "lowerdir=$golden/document-files,upperdir=$root/runtime/stage-instance/upper,workdir=$root/runtime/stage-instance/work" "$(overlay_point "$1")" || die "cannot mount the document-files overlay of $1"
}

overlay_umount()
{
    overlay_mounted "$1" || return 0
    "$STAGE_UMOUNT" "$(overlay_point "$1")" || die "cannot unmount $(overlay_point "$1"): something still uses it"
}

## Processes whose working directory is inside the instance: commands entered from outside the unit's cgroup
## (stage-enter.sh), which a unit stop does not end.
strays()
{
    local root=$1 entry cwd
    for entry in /proc/[0-9]*
    do
        cwd=$(readlink "$entry/cwd" 2> /dev/null) || continue
        case "$cwd" in "$root"|"$root"/*) printf '%s ' "${entry#/proc/}" ;; esac
    done
}

## <candidate> <base>: the candidate's top-level directories that are never deployed, one per line: the base does
## not have them and the deployment scope does not name them (leftovers a development checkout keeps). An instance
## does not get them, or the starter would find a manifest there with no prepared
## dependencies, and their manifests are not compared.
## Decision: frontend/ with a package.json is deployed even where the base has none yet: dependencies.mjs selects
## <project>/frontend/package.json whenever it exists, and a release carries it and its lock without a scope entry
## (release-scope.mjs applicationManifests). A lone lock selects nothing and stays a leftover, as in a release.
## Change both together. Its manifests are then compared, so such a candidate goes through sync-deps first.
undeployed_tops()
{
    local candidate=$1 base=$2 entry top
    for entry in "$candidate"/*/ "$candidate"/.[!.]*/
    do
        [ -d "$entry" ] || continue
        top=$(basename "$entry")
        if [ "$top" = frontend ] && [ -f "$candidate/frontend/package.json" ]; then continue; fi
        if [ ! -e "$base/$top" ] && ! grep -qsF "\"$top\"" "$candidate/deployment-scope.json"; then printf '%s\n' "$top"; fi
    done
}

## <candidate> <base>: the candidate's dependency manifests that are not the base's, byte for byte, as relative
## paths: package.json, package-lock.json, npm.sh, dnf.sh anywhere, and @boilerplate/node-version.
manifest_differences()
{
    local candidate=$1 base=$2 manifest rel skip
    skip=$(undeployed_tops "$candidate" "$base")
    while IFS= read -r -d '' manifest
    do
        rel=${manifest#"$candidate"/}
        if grep -qxF -- "${rel%%/*}" <<< "$skip"; then continue; fi
        cmp -s "$manifest" "$base/$rel" || printf '%s\n' "$rel"
    done < <(find "$candidate" \( -name node_modules -o -name runtime -o -name datastore -o -name .git \) -prune -o -type f \( -name package.json -o -name package-lock.json -o -name npm.sh -o -name dnf.sh -o -path "$candidate/@boilerplate/node-version" \) -print0)
}
