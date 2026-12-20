#!/bin/bash
# Cold release backup copy and retention, shared by deploy-release.sh and its offline regression.
#
# bp_backup_copy SOURCE DESTINATION_DIR [PREVIOUS_DIR]
#   Copies SOURCE (file or directory) into DESTINATION_DIR. When PREVIOUS_DIR (the
#   directory of the previous COMPLETE backup that mirrors DESTINATION_DIR) exists, files unchanged by size
#   and mtime become hard links to it instead of new copies. Deployment filesystems
#   without reflink support otherwise duplicated ~20 GB of document files per
#   deploy. Backups are never modified in place: rollback copies OUT of them
#   (rollback-release.sh uses cp -a), so shared inodes cannot be written through.
#
# bp_backup_prune RELEASES_DIR KEEP PROTECTED
#   Keeps the KEEP newest complete backups (by their `complete` marker) and the
#   PROTECTED one, and removes every other backup-XXXXXXXX directory, including
#   incomplete leftovers of failed deployments. KEEP must be at least 1.

bp_backup_copy()
{
    local source=$1 destination=$2 previous=${3:-}
    local link=()
    # PREVIOUS mirrors DESTINATION in the previous backup (e.g. <prev>/code for
    # <new>/code): rsync looks up <PREVIOUS>/<entry>/... for <DESTINATION>/<entry>/...
    if [[ -n $previous && -d $previous ]]
    then
        link=(--link-dest="$(cd "$previous" && pwd -P)")
    fi
    rsync -aH "${link[@]}" -- "$source" "$destination/"
}

bp_backup_prune()
{
    local releases=$1 keep=$2 protected=$3
    [[ $keep =~ ^[1-9][0-9]*$ ]] || { echo "Backup retention must keep at least one backup: $keep" >&2; return 1; }
    [[ -f $protected/complete ]] || { echo "Refusing to prune without a complete protected backup: $protected" >&2; return 1; }
    local protected_real kept=0 entry directory
    protected_real=$(cd "$protected" && pwd -P)
    local ordered=()
    mapfile -t ordered < <(
        for directory in "$releases"/backup-*
        do
            [[ -d $directory && ! -L $directory && -f $directory/complete ]] || continue
            printf '%s\t%s\n' "$(stat -c %Y "$directory/complete")" "$directory"
        done | sort -rn -k1,1 | cut -f2-
    )
    local retained=("$protected_real")
    for directory in "${ordered[@]}"
    do
        (( kept < keep )) || break
        retained+=("$(cd "$directory" && pwd -P)")
        kept=$((kept + 1))
    done
    for directory in "$releases"/backup-*
    do
        [[ -d $directory && ! -L $directory ]] || continue
        [[ $(basename "$directory") =~ ^backup-[A-Za-z0-9]{8}$ ]] || continue
        local real
        real=$(cd "$directory" && pwd -P)
        local hold=0
        for entry in "${retained[@]}"
        do
            [[ $entry = "$real" ]] && hold=1
        done
        (( hold )) && continue
        rm -rf -- "$directory"
        echo "Pruned release backup: $directory"
    done
}

if [[ ${BASH_SOURCE[0]} = "$0" ]]
then
    set -Eeuo pipefail
    command=${1:?usage: release-backup.sh copy SOURCE DESTINATION [PREVIOUS] | prune RELEASES KEEP PROTECTED}
    shift
    case "$command" in
        copy) bp_backup_copy "$@" ;;
        prune) bp_backup_prune "$@" ;;
        *) echo "Unknown command: $command" >&2; exit 1 ;;
    esac
fi
