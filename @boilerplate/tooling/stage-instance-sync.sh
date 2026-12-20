#!/bin/bash
## stage-instance.sh's sync-deps step: a pipeline run that changes dependency manifests gets them installed on the
## whole stage, because every dynamic instance runs on the base instance's node_modules (owner decision,
## 2026-11-11: no install inside an instance, no fallback to another tier).
##   stage-instance.sh sync-deps <candidate-dir> --owner <name> (--changed <file> | --all)
##   stage-instance.sh sync-deps --revert [--owner <name> | --force]
##   stage-instance.sh sync-deps --status
## sync: the candidate's manifests that differ from the base's (the set create compares) replace the base's, the
## modules they belong to are installed as a release installs them (changed dnf.sh scripts as root, then
## dependencies.sh install and verify for those modules), and the base is restarted and must be READY.
## --changed names a file with the paths the candidate changed against its own base commit, one per line. A
## differing manifest that is not among them was not changed by this candidate: the base moved ahead of it, and
## installing the candidate's would DOWNGRADE the base. That is refused (exit 3) and nothing is touched.
## --all is for a person who knows the candidate is current.
## Failure of the install or of the base's READY: the previous manifests are put back, installed, the base
## started again, and the exit is 1 with the reason.
## The records are under <base>/runtime/stage-sync (stage-instance-sync-steps.sh lists them): own/ keeps the base's
## own files, pending names the sync in flight from before the base is touched, marker the completed one. A
## deployment that brings exactly the marked manifests clears them (stage-deploy-guard.sh bp_stage_sync_*).
## --revert puts the base's own back after a completed or an interrupted sync. What it cannot undo (the system
## packages a sync's dnf.sh added, by name from the package list before and after its install, or the dnf.sh when
## that list could not be read; the node_modules of a module that is no longer a root) is kept in
## <base>/runtime/stage-sync-unrestored until an operator removes it; while it holds entries every revert names
## them and exits 1, never 0.
## While a sync is in force or pending another owner's sync is refused (exit 7) naming the first: two dependency
## sets cannot be installed in one node_modules, and waiting could last as long as the first run.
## Mechanism: the host's deployment lock and the change lock, both exclusive, for the whole step and before the
## records are read: no create, no start, no deployment, no other sync meanwhile. It waits (STAGE_SYNC_DRIVE_WAIT,
## 300 s) until no command is entered into a running instance, then stops every running instance and marks it
## stale: its code was checked against the manifests that are being replaced, and its starter would refuse the
## new node_modules.
## Refused (exit 3): a changed @boilerplate/node-version (the unit and the Node installation need a release) and a
## manifest in a module directory the base does not have (its code is not deployed).
## Exit codes: 0 done or nothing to do, 1 failure (named) or something a revert cannot undo, 2 usage,
## 3 not this candidate's to sync, 7 another owner's sync is in force.
## The last line on standard output, on every exit of a sync or a revert and also with empty lists, is one JSON
## object naming the instances this call disturbed, for the caller that has to tell runs it interrupted:
##   {"event":"stage-instance-sync","action":"sync|revert","owner":…,"exit":N,"stopped":[…],"stale":[…]}
## Pitfall: SIGKILL prints nothing, so a missing line means unknown, never "nothing disturbed". No `exec` may
## replace this shell, or the EXIT trap is lost. --status prints no such line.
set -euo pipefail
TOOLING=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
source "$TOOLING/stage-instance-lib.sh"
source "$TOOLING/stage-instance-sync-steps.sh"
stopped=(); stale=(); owner=""; revert=""
json_string() { local s=${1//\\/\\\\}; s=${s//\"/\\\"}; printf '"%s"' "$(printf '%s' "$s" | tr -d '\000-\037')"; }
## Instance names passed valid_name: no character needs escaping.
json_names() { local out="" name; for name in "$@"; do out+=${out:+,}\"$name\"; done; printf '[%s]' "$out"; }
report()
{
    local rc=$?
    printf '{"event":"stage-instance-sync","action":"%s","owner":%s,"exit":%d,"stopped":%s,"stale":%s}\n' "$([ -n "$revert" ] && echo revert || echo sync)" \
        "$([ -n "$owner" ] && json_string "$owner" || echo null)" "$rc" "$(json_names "${stopped[@]}")" "$(json_names "${stale[@]}")"
}
## A signal leaves $? at the interrupted command's status inside the EXIT trap: exit with the signal's own code.
trap report EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
need_root
base=$(stage_base)
state=$base/runtime/stage-sync
marker=$state/marker
pending=$state/pending
ledger=$base/runtime/stage-sync-unrestored
candidate=""; changed_list=""; all=""; force=""; current=""
status()
{
    [ ! -f "$marker" ] || cat "$marker"
    [ ! -f "$pending" ] || echo "stage-instance: an interrupted sync of $(sed -n 's/^owner=//p' "$pending") since $(sed -n 's/^time=//p' "$pending"): $(sed -n 's/^file=//p' "$pending" | paste -sd ' ' -)"
    [ -f "$marker" ] || [ -f "$pending" ] || echo "stage-instance: the base's own dependencies are installed"
    ledger_clean 2>&1 || true
}
while [ $# -gt 0 ]
do
    case "$1" in
        --owner) owner=${2:?--owner takes a name}; shift 2 ;;
        --changed) changed_list=${2:?--changed takes a file}; shift 2 ;;
        --all) all=1; shift ;;
        --revert) revert=1; shift ;;
        --force) force=1; shift ;;
        --status) trap - EXIT; status; exit 0 ;;
        -*) die "sync-deps: unknown option $1" 2 ;;
        *) candidate=$1; shift ;;
    esac
done
marker_field() { sed -n "s/^$1=//p" "$marker" 2> /dev/null | head -n 1; }
as_base() { stage_enter "$base" bash -c 'cd "$1" && source @boilerplate/tooling/stage-node-env.sh "$1" && shift && exec "$@"' _ "$base" "$@"; }
own() { [ "$(id -u)" -ne 0 ] || chown -R "$STAGE_USER:$STAGE_USER" "$@"; }

if [ -n "$revert" ]
then
    lock_stage
    promote
    if [ ! -d "$state" ]; then ledger_clean || exit 1; echo "stage-instance: nothing to revert: the base's own dependencies are installed"; exit 0; fi
    current=$(state_owner)
    if [ -z "$current" ]
    then
        ## Records without a marker or a pending sync: a sync stopped before it touched the base.
        rm -rf "$state"
        echo "stage-instance: an interrupted sync had changed nothing on $base; its record is removed"
        ledger_clean || exit 1
        exit 0
    fi
    if [ -z "$force" ] && [ -n "$owner" ] && [ "$owner" != "$current" ]; then ledger_clean || true; die "the dependencies installed on $base are $current's, not $owner's; nothing was changed" 7; fi
    mapfile -t files < <(state_files)
    [ -f "$marker" ] && [ ! -f "$pending" ] || echo "stage-instance: $current's sync did not complete; reverting it"
    hold_stage
    started=$(date +%s)
    undo_sync "${files[@]}"
    echo "stage-instance: $current's dependencies reverted on $base (${#files[@]} manifest(s)); the base was down $(( $(date +%s) - started )) s"
    ledger_clean || exit 1
    exit 0
fi

[ -n "$candidate" ] && [ -n "$owner" ] || die "usage: stage-instance.sh sync-deps <candidate-dir> --owner <name> (--changed <file> | --all)" 2
[ -n "$all" ] || [ -f "$changed_list" ] || die "sync-deps needs --changed <file> (the paths the candidate changed against its own base commit) or --all" 2
candidate=$(cd "$candidate" && pwd)
lock_stage
promote
current=$(state_owner)
if [ -n "$current" ] && [ "$current" != "$owner" ]
then
    [ -f "$pending" ] && die "an interrupted sync of $current stands on $base since $(sed -n 's/^time=//p' "$pending"); $owner cannot install others beside it. It is to be reverted first (stage-instance.sh sync-deps --revert)" 7
    die "the dependencies of $current are installed on $base since $(marker_field time); $owner cannot install others beside them. Wait for that run to deliver or end (stage-instance.sh sync-deps --status)" 7
fi
## Records without a marker or a pending sync: one stopped before it touched the base; its own/ is not trusted.
[ -n "$current" ] || rm -rf "$state"
mapfile -t files < <(manifest_differences "$candidate" "$base")
mapfile -t carried < <(sed -n 's/^file=//p' "$pending" 2> /dev/null)
[ ${#files[@]} -gt 0 ] || [ ${#carried[@]} -gt 0 ] || { echo "stage-instance: the candidate's dependency manifests are the base's; nothing to install"; exit 0; }
foreign=()
for rel in "${files[@]}"
do
    [ "$rel" != "@boilerplate/node-version" ] || die "the candidate changes the Node version: that needs a release, not a dependency sync" 3
    ## Mechanism: frontend/ is no module but the application's composed frontend manifest, which create compares
    ## even where the base has none yet (undeployed_tops); `dependencies.sh install frontend` prepares it into
    ## runtime/vue, so a base without frontend/ can take it. Any other directory the base lacks holds code.
    case "$rel" in frontend/*) ;; *) [ -d "$base/$(dirname "$rel")" ] || die "$rel belongs to a module the base instance does not have: its code needs a deployment first" 3 ;; esac
    ## Synced before by this owner and now changed back counts as the candidate's own change.
    [ -n "$all" ] || grep -qxF -- "$rel" "$changed_list" || [ -e "$state/own/$rel" ] || foreign+=("$rel")
done
if [ ${#foreign[@]} -gt 0 ]
then
    echo "stage-instance: these manifests differ from the base instance's, but this candidate did not change them:" >&2
    printf '  %s\n' "${foreign[@]}" >&2
    echo "stage-instance: the base instance moved ahead of the candidate's base; installing them would downgrade it. Start the run again from the current base. Nothing was changed." >&2
    exit 3
fi
ledger_clean || echo "stage-instance: (the entries above do not stop this sync; they stay until an operator removes them)" >&2

hold_stage
mkdir -p "$state/own"
for rel in "${files[@]}"
do
    dir=$(dirname "$rel")
    grep -qxF -- "$dir" "$state/own/.dirs" 2> /dev/null || { printf '%s\n' "$dir" >> "$state/own/.dirs"; [ -e "$base/$dir/node_modules" ] || printf '%s\n' "$dir" >> "$state/own/.no-tree"; }
    [ -e "$state/own/$rel" ] || grep -qxF -- "$rel" "$state/own/.absent" 2> /dev/null && continue
    ## Through a temporary name: a copy cut short must never be taken for the base's own file.
    if [ -e "$base/$rel" ]; then mkdir -p "$state/own/$dir"; cp -p "$base/$rel" "$state/own/$rel.new"; mv "$state/own/$rel.new" "$state/own/$rel"; else printf '%s\n' "$rel" >> "$state/own/.absent"; fi
done
mapfile -t all_files < <(printf '%s\n' "${files[@]}" "${carried[@]}" $(sed -n 's/^file=[0-9a-f]* //p' "$marker" 2> /dev/null) | sed '/^$/d' | sort -u)
{ printf 'owner=%s\ntime=%s\n' "$owner" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"; printf 'file=%s\n' "${all_files[@]}"; } > "$pending.new"
mv "$pending.new" "$pending"
own "$state"
started=$(date +%s)
base_stop
for rel in "${files[@]}"
do
    case "$rel" in frontend/*) [ -d "$base/frontend" ] || { mkdir "$base/frontend"; own "$base/frontend"; } ;; esac
    cp "$candidate/$rel" "$base/$rel"; own "$base/$rel"
done
mapfile -t install_files < <(printf '%s\n' "${files[@]}" "${carried[@]}" | sed '/^$/d' | sort -u)
mapfile -t dnf < <(printf '%s\n' "${install_files[@]}" | grep '/dnf\.sh$' || true)
if [ ${#dnf[@]} -gt 0 ]
then
    printf '%s\n' "${dnf[@]}" > "$state/system-packages.new"; mv "$state/system-packages.new" "$state/system-packages"
    ## The baseline for what the dnf.sh scripts add; none when the packages cannot be listed (then keep_added
    ## and promote record the dnf.sh paths instead).
    if installed_packages > "$state/packages-before.new"; then mv "$state/packages-before.new" "$state/packages-before"; else rm -f "$state/packages-before.new" "$state/packages-before"; fi
fi
reason=""
if ! install "${install_files[@]}"; then reason="the install failed"; elif ! base_start; then reason="the base instance did not become READY on the new dependencies"; base_stop || true; fi
if [ -n "$reason" ]
then
    ## Back to what was installed before this owner's syncs: the base's own files.
    current=$owner undo_why="$reason; "
    [ ${#all_files[@]} -eq ${#files[@]} ] || echo "stage-instance: $owner's earlier sync is undone with this one" >&2
    undo_sync "${all_files[@]}"
    ledger_clean || true
    die "$reason; the previous dependencies are installed again and $base is READY (down $(( $(date +%s) - started )) s)"
fi
{
    printf 'owner=%s\ncandidate=%s\ntime=%s\n' "$owner" "$candidate" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    ## Every file ever synced by this owner stays listed until the base's own content is back in it.
    for rel in "${all_files[@]}"
    do
        if [ -e "$state/own/$rel" ] && cmp -s "$state/own/$rel" "$base/$rel"; then continue; fi
        grep -qxF -- "$rel" "$state/own/.absent" 2> /dev/null && [ ! -e "$base/$rel" ] && continue
        printf 'file=%s %s\n' "$(sha256sum "$base/$rel" | cut -d' ' -f1)" "$rel"
    done
} > "$marker.new"
## What the dnf.sh scripts added is kept before the in-flight records go: a revert moves it to the ledger.
[ ${#dnf[@]} -eq 0 ] || keep_added "${dnf[@]}"
mv "$marker.new" "$marker"; rm -f "$pending" "$state/system-packages" "$state/packages-before"; own "$state"
if ! grep -q '^file=' "$marker"
then
    ## Back on the base's own manifests, but what an earlier sync of this owner added is still installed.
    promote_added "$owner"
    rm -rf "$state"; echo "stage-instance: the base's own dependencies are installed again"
fi
echo "stage-instance: $owner's dependencies are installed on $base (${#files[@]} manifest(s): ${files[*]}); the base was down $(( $(date +%s) - started )) s; every instance was stopped and is stale"
