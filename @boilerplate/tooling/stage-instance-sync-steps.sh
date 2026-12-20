#!/bin/bash
## Sourced by stage-instance-sync.sh: the steps a dependency sync and its revert are made of. They read the caller's
## $base, $state, $marker, $pending, $ledger, $current (whose sync is being undone) and its stopped/stale lists.
## The records (description: @boilerplate/documentation/stage-instances.md, "A run that changes dependencies"):
##   $state/own/       the base's own manifests, each copied before the base is touched (.absent: did not exist,
##                     .dirs: module directories seen, .no-tree: those of them that had no node_modules then)
##   $state/pending    owner=, time=, file=<rel>: every file this owner's syncs touched; written before the base
##                     is stopped, removed when the marker stands. Pending without a marker is an interrupted sync.
##   $state/marker     the completed sync (owner, candidate, time, file=<sha256> <rel>)
##   $state/system-packages  the dnf.sh paths of the sync in flight, written before its install runs them
##   $state/packages-before  the installed packages before those dnf.sh scripts ran (missing: could not be listed)
##   $state/added-packages   what the completed syncs of this owner added: `package <name.arch>` lines, or
##                     `system <dnf.sh rel>` when the packages could not be told. Kept, not in the ledger: a delivery
##                     makes them the release's own and drops this with the marker; an undo moves them to the ledger.
##   $ledger           what a revert cannot undo, one line each: <system|package|tree> <owner> <time> <rel>. Written
##                     before any step that could lose the knowledge; removed by an operator only, never by these scripts.

## The steps that reach the installed service, replaceable by the offline tests.
base_stop() { if [ -n "${STAGE_SYNC_BASE_STOP:-}" ]; then "$STAGE_SYNC_BASE_STOP" "$base"; else "$STAGE_SYSTEMCTL" stop project.service; fi; }
base_start()
{
    if [ -n "${STAGE_SYNC_BASE_START:-}" ]; then "$STAGE_SYNC_BASE_START" "$base"; return; fi
    ## The report is shown only when the base is not READY. Not kept under $state: an undo removes that.
    local report
    "$STAGE_SYSTEMCTL" start project.service || return 1
    report=$(as_base bash @boilerplate/tooling/ready.sh --wait "${STAGE_SYNC_READY_WAIT:-300}" 2>&1) || { printf '%s\n' "$report" | tail -n 20 >&2; return 1; }
}
## <relative manifest paths…>: as a release does it. dnf.sh as root from the base; then the modules' locked trees.
install()
{
    if [ -n "${STAGE_SYNC_INSTALL:-}" ]; then "$STAGE_SYNC_INSTALL" "$base" "$@"; return; fi
    local rel targets=()
    for rel in "$@"
    do
        case "$rel" in
            */dnf.sh) (cd "$base" && user=$STAGE_USER workingDirectory=$base bash "$base/$rel" < /dev/null) || return 1 ;;
        esac
        case "$(dirname "$rel")" in
            frontend|*/vite/frontend) targets+=(frontend) ;;
            *) targets+=("$(dirname "$rel")") ;;
        esac
    done
    mapfile -t targets < <(printf '%s\n' "${targets[@]}" | sort -u)
    as_base bash @boilerplate/tooling/dependencies.sh install --quiet "${targets[@]}" && as_base bash @boilerplate/tooling/dependencies.sh verify --quiet "${targets[@]}"
}
## The module directories that are dependency roots, physical paths one per line. Decision: asked from
## dependencies.mjs, which owns what a root is (today a module with an npm.sh), not decided here a second time.
base_roots()
{
    if [ -n "${STAGE_SYNC_ROOTS:-}" ]; then "$STAGE_SYNC_ROOTS" "$base"; return; fi
    as_base bash @boilerplate/tooling/dependencies.sh list | awk -F '\t' '$1 == "module" { print $4 }'
}
## The installed system packages, sorted, one name.arch per line. Decision: NAME.ARCH, not the full version, so an
## update or a further kernel version of an installed package is no addition. A failed or empty listing fails: a host
## always has packages, and an empty list taken as the truth would hide every addition.
installed_packages()
{
    local list
    if [ -n "${STAGE_SYNC_PACKAGES:-}" ]; then list=$("$STAGE_SYNC_PACKAGES" "$base") || return 1
    else list=$(rpm -qa --qf '%{NAME}.%{ARCH}\n') || return 1
    fi
    [ -n "$list" ] || return 1
    printf '%s\n' "$list" | LC_ALL=C sort -u
}
## <before-file>: the packages installed since it was listed. Pitfall: both sides are files and comm's own status is
## returned; a process substitution would hide a failed listing and pass an empty delta as "nothing added".
added_since()
{
    local now=$state/packages-now rc=0
    [ -s "$1" ] && installed_packages > "$now" || { rm -f "$now"; return 1; }
    LC_ALL=C comm -13 "$1" "$now" || rc=$?
    rm -f "$now"
    return "$rc"
}

## Commands entered into a running instance from outside its unit (a drive's CLI calls, lint, a reload): their
## working directory is inside the instance and they are not in the unit's cgroup.
entered()
{
    local name root entry cwd
    [ -z "${STAGE_UNPRIVILEGED_TEST:-}" ] || return 0
    for name in $(instance_names)
    do
        unit_live "$name" || continue
        root=$(instance_root "$name")
        for entry in /proc/[0-9]*
        do
            cwd=$(readlink "$entry/cwd" 2> /dev/null) || continue
            case "$cwd" in "$root"|"$root"/*) grep -qsF "$(unit_of "$name")" "$entry/cgroup" || printf '%s(pid %s) ' "$name" "${entry#/proc/}" ;; esac
        done
    done
}

## No create, start or deployment from here to the end. Taken before the records are read, so no other sync or
## revert changes them between the owner check and the work.
lock_stage()
{
    [ -f "$STAGE_RELEASE_LOCK" ] || : > "$STAGE_RELEASE_LOCK"
    host_lock "$STAGE_RELEASE_LOCK" 9 exclusive 120 || die "a deployment, a create or another sync holds the host lock ($STAGE_RELEASE_LOCK); nothing was changed"
    host_lock "$STAGE_CHANGE_LOCK" 8 exclusive 30 || die "a deployment is replacing dependencies ($STAGE_CHANGE_LOCK); nothing was changed"
}
## Nothing runs on the node_modules that are replaced: running instances are stopped, every instance is stale.
hold_stage()
{
    local waited=0 busy name
    while busy=$(entered) && [ -n "$busy" ]
    do
        [ "$waited" -lt "${STAGE_SYNC_DRIVE_WAIT:-300}" ] || die "commands are still running inside instances after $waited s: $busy; nothing was changed"
        sleep 5; waited=$((waited + 5))
    done
    stage_lock
    for name in $(instance_names)
    do
        if unit_live "$name"; then echo "stage-instance: stopping $name: it runs on the dependencies that are replaced"; stopped+=("$name"); stop "$name"; fi
        printf 'dependency sync of %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$(instance_root "$name")/runtime/stage-instance/stale"; stale+=("$name")
    done
}
stop()
{
    local name=$1 waited=0
    "$STAGE_SYSTEMCTL" stop -- "$(unit_of "$name")" || true
    while unit_live "$name"; do [ "$waited" -lt 120 ] || die "$(unit_of "$name") did not stop"; sleep 1; waited=$((waited + 1)); done
    overlay_umount "$name"
}

## The owner of the sync the records describe (marker or pending), empty when there is none.
## Either file may be missing: sed's complaint about it is no failure here.
state_owner() { { sed -n 's/^owner=//p' "$marker" "$pending" 2> /dev/null || true; } | head -n 1; }
## Every file the records list: the marker's and the pending sync's.
state_files() { { sed -n 's/^file=\([0-9a-f]* \)\{0,1\}//p' "$marker" "$pending" 2> /dev/null || true; } | sort -u; }

## <kind> <owner> <relative paths…>: added to the ledger once each, atomically.
ledger_add()
{
    local kind=$1 who=${2:-unknown} rel now
    shift 2
    [ $# -gt 0 ] || return 0
    now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
    {
        cat "$ledger" 2> /dev/null || true
        for rel in "$@"; do awk -v k="$kind" -v r="$rel" '$1 == k && $4 == r { found = 1 } END { exit !found }' "$ledger" 2> /dev/null || printf '%s %s %s %s\n' "$kind" "$who" "$now" "$rel"; done
    } > "$ledger.new"
    mv "$ledger.new" "$ledger"
    own "$ledger"
}
## Returns 1 after naming every ledger entry, 0 when the ledger holds none.
ledger_clean()
{
    local kind who time rel
    [ -s "$ledger" ] || return 0
    echo "stage-instance: a dependency sync left what a revert cannot undo ($ledger):" >&2
    while read -r kind who time rel
    do
        case "$kind" in
            system) echo "  system packages installed by $rel ($who's sync, $time): a dnf.sh only adds; compare \`dnf history\` and remove what it added" >&2 ;;
            package) echo "  system package $rel, added by $who's sync ($time) and still installed: a revert removes no package; remove it with dnf when nothing else needs it" >&2 ;;
            tree) echo "  $rel/node_modules ($who's sync, $time): no longer a dependency root, and it existed before the sync; remove or restore it" >&2 ;;
        esac
    done < "$ledger"
    echo "stage-instance: when an operator has dealt with them: rm $ledger" >&2
    return 1
}
## A system-packages record at the start of a call, or in an undo, belongs to a sync that may have run its dnf.sh
## scripts and did not complete: into the ledger before anything else happens.
promote()
{
    local rels added who
    [ -f "$state/system-packages" ] || return 0
    mapfile -t rels < "$state/system-packages"
    who=$(sed -n 's/^owner=//p' "$pending" 2> /dev/null || true)
    ledger_add system "$who" "${rels[@]}"
    if added=$(added_since "$state/packages-before"); then mapfile -t rels < <(printf '%s' "$added" | sed '/^$/d'); ledger_add package "$who" "${rels[@]}"; fi
}
## <dnf.sh rels…>: at a sync's completion, what its dnf.sh scripts added joins $state/added-packages; the dnf.sh paths
## when the packages cannot be told (no listing before or after), so a later undo never reads as clean by mistake.
keep_added()
{
    local added rel
    {
        cat "$state/added-packages" 2> /dev/null || true
        if added=$(added_since "$state/packages-before"); then printf '%s' "$added" | sed '/^$/d; s/^/package /'
        else for rel in "$@"; do printf 'system %s\n' "$rel"; done
        fi
    } | LC_ALL=C sort -u > "$state/added-packages.new"
    mv "$state/added-packages.new" "$state/added-packages"
}
## <owner>: $state/added-packages into the ledger, the packages only while still installed (all of them when the
## listing fails). Called by every undo of a completed sync, before anything else changes.
promote_added()
{
    local who=$1 kind rel now listed="" packages=() systems=()
    [ -s "$state/added-packages" ] || return 0
    if now=$(installed_packages); then listed=1; fi
    while read -r kind rel
    do
        case "$kind" in
            package) if [ -z "$listed" ] || grep -qxF -- "$rel" <<< "$now"; then packages+=("$rel"); fi ;;
            system) systems+=("$rel") ;;
        esac
    done < "$state/added-packages"
    ledger_add package "$who" "${packages[@]}"
    ledger_add system "$who" "${systems[@]}"
}

## <relative paths…>: the base's own files back from own/ (a path listed in own/.absent did not exist). An empty
## frontend/ goes too: a sync creates it for an application manifest the base did not have, and it selects nothing.
restore_own()
{
    local rel
    for rel in "$@"
    do
        if grep -qxF -- "$rel" "$state/own/.absent" 2> /dev/null; then rm -f "$base/$rel"; else cp -p "$state/own/$rel" "$base/$rel"; fi
    done
    rmdir "$base/frontend" 2> /dev/null || true
}
## <relative paths…>: the base back on its own dependencies, then $state removed; dies naming what is left. What it
## cannot undo is in the ledger before the install, the start and the removal of $state. $undo_why prefixes messages.
undo_sync()
{
    local dir roots="" listed="" physical trees=()
    promote
    promote_added "$current"
    base_stop
    restore_own "$@"
    ## A module whose manifests the base did not have is a root no more once they are gone: the install selects
    ## nothing there, so its node_modules is removed when it did not exist before, or recorded.
    for dir in $(sed -n 's|/[^/]*$||p' "$state/own/.absent" 2> /dev/null | sort -u)
    do
        case "$dir" in frontend|*/vite/frontend) continue ;; esac
        [ -e "$base/$dir/node_modules" ] || continue
        [ -n "$listed" ] || { roots=$(base_roots) || die "${undo_why:-}the dependency roots of $base could not be listed; it is STOPPED with its own manifests: run the revert again"; listed=1; }
        physical=$(cd "$base/$dir" && pwd -P)
        grep -qxF -- "$physical" <<< "$roots" && continue
        if grep -qxF -- "$dir" "$state/own/.no-tree" 2> /dev/null; then rm -rf "${base:?}/$dir/node_modules"; else trees+=("$dir"); fi
    done
    ledger_add tree "$current" "${trees[@]}"
    install "$@" || die "${undo_why:-}the base's own dependencies could not be installed again; $base is STOPPED and its manifests are its own: run the revert again or a full release"
    base_start || { rm -rf "$state"; ledger_clean || true; die "${undo_why:-}the base's own dependencies are installed again but $base did not become READY"; }
    rm -rf "$state"
}
