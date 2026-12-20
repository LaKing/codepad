#!/bin/bash
## devpanel's modules tier, load step: replaces the stage instance's source with the candidate's (the current
## directory) and records which paths the load changed, so stage-reload.sh can restart only what that touches.
## Called by the project's testDrive.modules.load, which names what is source for its instance:
##   bash @boilerplate/tooling/stage-load.sh <instance> <collection-or-root-file>...
## A directory replaces its instance copy whole (--delete; node_modules and runtime stay the instance's), a file
## is copied. Every item must exist in the candidate; the caller decides what a missing one means.
##
## State, in <instance>/runtime/modules-tier/ (stage-reload.sh reads it, stage-reload-measure.sh warns on it):
##   changed-paths.tsv  written only after every copy succeeded: `path<TAB><path>` per changed file (content,
##                      symlink target, created or deleted; never attributes), and `full<TAB><reason>` when the
##                      threads cannot be assumed to run the tree the load started from
##   restart-pending    set before the first copy, removed by stage-reload.sh once the restart and readiness
##                      succeeded. Found at the start of a load, it means the previous drive's restart did not
##                      complete: the running threads may hold older code than the tree, so a diff against the
##                      tree could under-restart, and the list asks for a full restart.
## Decision: the diff comes from the copy itself (rsync --checksum --itemize), not from a second tree walk: the
## same pass that writes a file reports it, and a same-size edit within one second still counts. --checksum
## reads both sides, which the measured 3 s load has room for.
## Pitfall: a write to the instance tree outside a drive that no restart followed (a failed quick deploy) is
## not seen; a deployment's own full restart leaves threads and tree consistent, which is all the diff assumes.
## Runs as the tier's account (root over SSH); files are owned by codepad. Unprivileged (the offline
## regression, test-stage-reload.sh) the caller keeps ownership.
set -euo pipefail
instance=${1:?instance root}; shift
[ $# -gt 0 ] || { echo "stage-load: name at least one collection or root file" >&2; exit 2; }
state=$instance/runtime/modules-tier
list=$state/changed-paths.tsv
pending=$state/restart-pending
chown=()
[ "$(id -u)" -eq 0 ] && chown=(--chown=codepad:codepad)
mkdir -p "$state"
[ ${#chown[@]} -eq 0 ] || chown codepad:codepad "$state"
rm -f "$list"
previous=""
[ -e "$pending" ] && previous=$(head -n 1 "$pending")
printf 'load started %s, candidate %s\n' "$(date -u +%FT%TZ)" "$PWD" > "$pending"
changes=$(mktemp "$state/changes.XXXXXX")
trap 'rm -f "$changes" "$changes.out"' EXIT

## rsync's %i is 11 characters, then a space and the name. Y (the first) is `>`/`<`/`c`/`h` for a written
## item and `.` for attributes only; `*deleting` for a removal. Directories are left out: their files are listed.
record()
{
    local prefix="$1" line flags name
    while IFS= read -r line
    do
        flags=${line:0:11}
        name=${line:12}
        [[ "$name" == */ || "$name" == "." || "$name" == "./" ]] && continue
        case "$flags" in
            "*deleting"*|[\<\>ch]f*|[\<\>ch]L*|[\<\>ch]D*|[\<\>ch]S*) printf 'path\t%s\n' "$prefix$name" >> "$changes" ;;
        esac
    done
}

for item in "$@"
do
    if [ -d "$item" ]
    then
        rsync -a --delete --checksum --exclude node_modules --exclude runtime "${chown[@]}" --out-format='%i %n' "$item/" "$instance/$item/" > "$changes.out"
        record "${item%/}/" < "$changes.out"
    elif [ -e "$item" ] || [ -L "$item" ]
    then
        rsync -a --checksum "${chown[@]}" --out-format='%i %n' "$item" "$instance/$item" > "$changes.out"
        while IFS= read -r line; do [[ "${line:0:1}" =~ [\<\>ch] ]] && printf 'path\t%s\n' "$item" >> "$changes"; done < "$changes.out"
    else
        rm -f "$changes.out"
        echo "stage-load: the candidate has no $item" >&2
        exit 1
    fi
done
rm -f "$changes.out"
if [ -n "$previous" ]
then
    printf 'full\tthe previous drive restarted nothing to completion after its load (%s)\n' "$previous" >> "$changes"
fi
[ ${#chown[@]} -eq 0 ] || chown codepad:codepad "$changes" "$pending"
mv "$changes" "$list"
trap - EXIT
echo "stage-load: $(grep -c '^path' "$list" || true) changed path(s) recorded in $list${previous:+; the previous restart did not complete, a full restart follows}"
