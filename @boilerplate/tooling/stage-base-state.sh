#!/bin/bash
## The base instance's own state on a stage host: a root-owned copy of what makes the instance THIS instance and
## cannot be minted again (secrets/, config/, .env), kept outside the instance's tree, beside the golden copy.
##   stage-base-state.sh save [--new-identity] [<base>]    copy the base's state as a new version
##   stage-base-state.sh check [<base>]                    compare the base with the saved version: names only
##   stage-base-state.sh restore --missing|--all [<base>]  the base STOPPED: put back what is absent, or replace
##                                                         the whole state (the replaced one is MOVED aside)
##   stage-base-state.sh adopt <state-dir> [<base>]        import a directory holding secrets/ and config/ (a
##                                                         release's cold backup: runtime/releases/backup-*/state)
##   stage-base-state.sh set-aside [<base>]                the base STOPPED, no usable saved state: MOVE its
##                                                         secrets/ aside; the next start mints the instance's own
##   stage-base-state.sh list                              the saved versions
## A version is $STAGE_BASE_STATE_ROOT/s-<UTC stamp>/ with secrets/, config/, env (the .env) and identity; `current`
## names the newest. The data refresh saves one after its first verified boot and restores from it on a rebuild.
## Decision: not part of the golden copy. Every dynamic instance copies the golden copy, which therefore holds no
## secret of the base; this store is the base's own and only `restore` reads it. Same host, same instance: it is a
## backup, not a transfer between instances.
## Decision: the release's cold backup (runtime/releases/backup-*/state) holds the same files, but it lies inside
## the instance's tree, the runtime account can write it, and it keeps two generations of whatever it met: a
## deployment after damage records the damage. Here `save` refuses a state that does not carry this host's node
## identity or carries another one than the last save, so a foreign copy cannot replace the reference.
## Pitfall: <base>/secrets is what is saved; an instance that points SECRETS_DIR elsewhere is not covered.
## Run as root on the stage host. Exit codes: 0 done, 1 failure, 2 usage.
set -euo pipefail
TOOLING=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
source "$TOOLING/stage-instance-lib.sh"
STAGE_BASE_STATE_KEEP=${STAGE_BASE_STATE_KEEP:-5}
verb=${1:-}; [ -n "$verb" ] || { sed -n '2,12p' "${BASH_SOURCE[0]}" | sed 's/^## \{0,1\}//' >&2; exit 2; }
shift
as_owner() { if [ "$(id -u)" -eq 0 ]; then runuser -u "$STAGE_USER" -- "$@"; else "$@"; fi; }
state_root() { printf '%s' "${STAGE_BASE_STATE_ROOT:-$(stage_golden_root)/base-state}"; }
state_field() { sed -n "s/^$2=//p" "$1/identity" 2> /dev/null | head -n 1; }

## The name the instance mints ids under: ß.HOSTNAME, the host's own name.
state_host() { printf '%s' "${STAGE_BASE_HOSTNAME:-$(hostname)}"; }

## The node identity <dir>/config/db-ipconfig.json holds for this host (document-id, deriveServerId), or nothing.
state_node()
{
    local node=${STAGE_NODE:-}
    [ -n "$node" ] || node=$(source "$TOOLING/stage-node-env.sh" "$base" && printf '%s' "$NODE_BIN")
    "$node" -e 'let c = {}; try { c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); } catch { }
        const e = c[process.argv[2]]; const id = e !== null && typeof e === "object" ? e.nodeId : e;
        process.stdout.write(typeof id === "string" && /^[0-9a-f]{4}$/i.test(id) && id !== "0000" ? id.toLowerCase() : "");' "$1/config/db-ipconfig.json" "$(state_host)"
}

## The version `current` names, as an absolute path; fails silently when nothing was saved yet.
state_current()
{
    local store version
    store=$(state_root)
    version=$(readlink "$store/current" 2> /dev/null) || return 1
    [ -f "$store/$version/identity" ] || return 1
    printf '%s/%s' "$store" "$version"
}

## The starter holds this lock for its whole life: an application must not read half-replaced secrets. The file
## is the runtime account's and is only read here: created by root, the starter could no longer open it.
base_stopped()
{
    local lock=$base/runtime/processes/application.lock
    as_owner mkdir -p "$base/runtime/processes"
    [ -e "$lock" ] || as_owner sh -c ': >> "$1"' _ "$lock"
    exec 4< "$lock"
    flock -n 4 || die "the base instance $base is running (application.lock is held): stop it first"
}

state_lock()
{
    local store
    store=$(state_root)
    mkdir -p "$store"; chmod 700 "$store"
    exec 5> "$store/.lock"
    flock -n 5 || die "another stage-base-state.sh is running"
}

## <source dir with secrets/ and config/> <its .env or nothing> <origin> <accept a changed identity 0|1>
publish()
{
    local source=$1 env=$2 origin=$3 accept=$4 store node saved current build stamp version
    for version in secrets config
    do
        [ -d "$source/$version" ] && [ ! -L "$source/$version" ] || die "$source/$version is not a real directory: nothing saved"
    done
    node=$(state_node "$source")
    [ -n "$node" ] || die "$source/config/db-ipconfig.json holds no node identity for $(state_host): this is not that instance's state (another host's copy, or an instance that never booted). Nothing saved"
    state_lock; store=$(state_root)
    if current=$(state_current)
    then
        saved=$(state_field "$current" node)
        [ "$saved" = "$node" ] || [ "$accept" = 1 ] || die "the node identity is $node, the saved state's is $saved: an instance does not change its node by itself, so this state is not saved over the reference. If the change is meant: save --new-identity"
    fi
    stamp=$(date -u +%Y%m%dT%H%M%SZ)
    build=$(mktemp -d "$store/.build-XXXXXX")
    trap 'rm -rf "$build"' EXIT
    cp -a "$source/secrets" "$source/config" "$build/"
    [ -z "$env" ] || [ ! -f "$env" ] || cp -p "$env" "$build/env"
    printf 'host=%s\nnode=%s\nmade=%s\norigin=%s\n' "$(state_host)" "$node" "$(date -u +%FT%TZ)" "$origin" > "$build/identity"
    chmod 700 "$build"
    mv -T "$build" "$store/s-$stamp"; trap - EXIT
    ln -sfn "s-$stamp" "$store/.current.new" && mv -T "$store/.current.new" "$store/current"
    echo "stage-base-state: s-$stamp is current under $store (node $node, $(find "$store/s-$stamp/secrets" "$store/s-$stamp/config" -type f | wc -l) files, from $origin)"
    ## Retention: the newest versions stay, so one bad save does not cost the last good state.
    for version in $(ls -d "$store"/s-* | sort -r | tail -n +$((STAGE_BASE_STATE_KEEP + 1)))
    do
        rm -rf --one-file-system -- "$version"
        echo "stage-base-state: removed superseded $(basename "$version")"
    done
}

## Every file below secrets/ and config/ of <dir>, as relative paths.
state_files() { (cd "$1" && find secrets config \( -type f -o -type l \) 2> /dev/null | LC_ALL=C sort); }

check()
{
    local current live saved file same=0
    live=$(state_node "$base")
    if ! current=$(state_current)
    then
        printf 'saved: none\nlive: node %s\nidentity: unsaved\n' "${live:-absent}"
        return 0
    fi
    saved=$(state_field "$current" node)
    printf 'saved: %s node %s made %s\nlive: node %s\n' "$(basename "$current")" "$saved" "$(state_field "$current" made)" "${live:-absent}"
    if [ -z "$live" ]; then echo "identity: absent"; elif [ "$live" = "$saved" ]; then echo "identity: same"; else echo "identity: differs"; fi
    while IFS= read -r file
    do
        if [ ! -e "$base/$file" ] && [ ! -L "$base/$file" ]; then echo "missing $file"
        elif cmp -s "$current/$file" "$base/$file"; then same=$((same + 1))
        else echo "changed $file"
        fi
    done < <(state_files "$current")
    while IFS= read -r file
    do
        [ -e "$current/$file" ] || [ -L "$current/$file" ] || echo "added $file"
    done < <(state_files "$base")
    if [ -f "$current/env" ]
    then
        if [ ! -f "$base/.env" ]; then echo "missing .env"; elif cmp -s "$current/env" "$base/.env"; then same=$((same + 1)); else echo "changed .env"; fi
    fi
    echo "same $same"
}

restore()
{
    local mode=${1:-} current store aside name copied
    case "$mode" in --missing|--all) ;; *) die "restore takes --missing (only what is absent) or --all (replace the whole state)" 2 ;; esac
    current=$(state_current) || die "no saved state under $(state_root): nothing to restore from (save, or adopt a release backup's state directory)"
    base_stopped
    state_lock; store=$(state_root)
    if [ "$mode" = --all ]
    then
        aside=$store/replaced-$(date -u +%Y%m%dT%H%M%SZ)
        for name in secrets config .env
        do
            [ -e "$base/$name" ] || [ -L "$base/$name" ] || continue
            ## A saved version without an env (adopted from a directory that had none) leaves the .env alone.
            [ "$name" != .env ] || [ -f "$current/env" ] || continue
            mkdir -p "$aside"; chmod 700 "$aside"
            mv -- "$base/$name" "$aside/$name"
            echo "stage-base-state: moved $base/$name -> $aside/$name"
        done
        cp -a "$current/secrets" "$current/config" "$base/"
        [ ! -f "$current/env" ] || cp -p "$current/env" "$base/.env"
        echo "stage-base-state: restored the whole state of $(basename "$current") (node $(state_field "$current" node)) into $base"
    else
        for name in secrets config
        do
            copied=$(rsync -a --ignore-existing --out-format="stage-base-state: restored $name/%n" "$current/$name/" "$base/$name/")
            grep -v '/$' <<< "$copied" || true
        done
        if [ -f "$current/env" ] && [ ! -e "$base/.env" ]; then cp -p "$current/env" "$base/.env"; echo "stage-base-state: restored .env"; fi
        echo "stage-base-state: missing files restored from $(basename "$current"); existing files untouched"
    fi
}

## For a base whose secrets are known to be another instance's and that has nothing saved to restore from. What the
## loaders and the MongoDB bootstrap mint comes back by itself; a provisioned credential (an AI provider's key, a
## mail account) does not, and is the operator's to provision again. The moved directory keeps every one of them.
set_aside()
{
    local store aside
    base_stopped
    [ -d "$base/secrets" ] && [ ! -L "$base/secrets" ] || die "$base/secrets is not a real directory: nothing to set aside"
    state_lock; store=$(state_root)
    aside=$store/replaced-$(date -u +%Y%m%dT%H%M%SZ)
    mkdir -p "$aside"; chmod 700 "$aside"
    mv -- "$base/secrets" "$aside/secrets"
    as_owner mkdir -m 700 "$base/secrets"
    echo "stage-base-state: moved $base/secrets -> $aside/secrets ($(find "$aside/secrets" -type f | wc -l) files); $base/secrets is empty"
}

case "$verb" in
    set-aside) [ -z "${1:-}" ] || export STAGE_BASE=$1; need_root; base=$(stage_base); set_aside ;;
    save)
        accept=0; [ "${1:-}" != --new-identity ] || { accept=1; shift; }
        [ -z "${1:-}" ] || export STAGE_BASE=$1
        need_root; base=$(stage_base)
        publish "$base" "$base/.env" "save:$base" "$accept"
        ;;
    adopt)
        [ -d "${1:-}" ] || die "adopt takes a directory holding secrets/ and config/" 2
        [ -z "${2:-}" ] || export STAGE_BASE=$2
        need_root; base=$(stage_base)
        publish "$(cd "$1" && pwd)" "$(cd "$1" && pwd)/.env" "adopt:$(cd "$1" && pwd)" 1
        ;;
    check) [ -z "${1:-}" ] || export STAGE_BASE=$1; need_root; base=$(stage_base); check ;;
    restore) [ -z "${2:-}" ] || export STAGE_BASE=$2; need_root; base=$(stage_base); restore "${1:-}" ;;
    list)
        need_root; base=$(stage_base)
        for version in "$(state_root)"/s-*
        do
            [ -f "$version/identity" ] || continue
            echo "$(basename "$version") node $(state_field "$version" node) made $(state_field "$version" made) origin $(state_field "$version" origin)$([ "$(readlink "$(state_root)/current")" != "$(basename "$version")" ] || echo ' (current)')"
        done
        ;;
    *) die "unknown verb $verb" 2 ;;
esac
