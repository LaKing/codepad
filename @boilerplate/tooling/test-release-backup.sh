#!/bin/bash
# Offline regression for release-backup.sh; uses only a temporary directory tree.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/release-backup.sh"
mkdir -p runtime/temporary
work=$(mktemp -d "$PWD/runtime/temporary/release-backup-test.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
fail()
{
    echo "FAIL: $*" >&2
    exit 1
}
inode()
{
    stat -c %i "$1"
}

# Copy without and with a previous backup: unchanged files are shared, changed ones are not.
mkdir -p "$work/live/datastore/files" "$work/live/datastore/db" "$work/releases"
printf 'photo' > "$work/live/datastore/files/a.jpg"
printf 'v1' > "$work/live/datastore/db/data.wt"
ln -s files/a.jpg "$work/live/datastore/link.jpg"
first="$work/releases/backup-AAAAAAAA"
mkdir -p "$first/state"
bp_backup_copy "$work/live/datastore" "$first/state"
[[ -f $first/state/datastore/files/a.jpg && -L $first/state/datastore/link.jpg ]] || fail "first copy is incomplete"
touch "$first/complete"
sleep 1
printf 'v2' > "$work/live/datastore/db/data.wt"
touch -d '+1 minute' "$work/live/datastore/db/data.wt"
second="$work/releases/backup-BBBBBBBB"
mkdir -p "$second/state"
bp_backup_copy "$work/live/datastore" "$second/state" "$first/state"
[[ $(inode "$first/state/datastore/files/a.jpg") = $(inode "$second/state/datastore/files/a.jpg") ]] || fail "unchanged file was not shared"
[[ $(inode "$first/state/datastore/db/data.wt") != $(inode "$second/state/datastore/db/data.wt") ]] || fail "changed file was shared"
[[ $(cat "$second/state/datastore/db/data.wt") = v2 && $(cat "$first/state/datastore/db/data.wt") = v1 ]] || fail "backup contents are wrong"
[[ $(inode "$work/live/datastore/files/a.jpg") != $(inode "$second/state/datastore/files/a.jpg") ]] || fail "a backup shares an inode with live data"
touch "$second/complete"
# A missing previous directory falls back to a full copy.
third="$work/releases/backup-CCCCCCCC"
mkdir -p "$third/state"
bp_backup_copy "$work/live/datastore" "$third/state" "$work/releases/backup-MISSING0/state"
[[ -f $third/state/datastore/files/a.jpg ]] || fail "copy without a previous backup failed"
touch "$third/complete"

# Prune: keep the newest complete ones plus the protected one; drop incomplete leftovers.
sleep 1
fourth="$work/releases/backup-DDDDDDDD"
mkdir -p "$fourth"
touch "$fourth/complete"
incomplete="$work/releases/backup-EEEEEEEE"
mkdir -p "$incomplete"
unrelated="$work/releases/not-a-backup"
mkdir -p "$unrelated"
touch -d '-3 hours' "$first/complete"
touch -d '-2 hours' "$second/complete"
touch -d '-1 hours' "$third/complete"
if bp_backup_prune "$work/releases" 0 "$fourth" 2> /dev/null
then
    fail "keep=0 was accepted"
fi
if bp_backup_prune "$work/releases" 2 "$incomplete" 2> /dev/null
then
    fail "an incomplete protected backup was accepted"
fi
bp_backup_prune "$work/releases" 2 "$fourth" > /dev/null
[[ -d $fourth && -d $third ]] || fail "the newest complete backups were not kept"
[[ ! -e $second && ! -e $first && ! -e $incomplete ]] || fail "older or incomplete backups remain"
[[ -d $unrelated ]] || fail "a non-backup directory was removed"
# Removing an older sharer leaves the newer backup's data intact.
[[ $(cat "$third/state/datastore/files/a.jpg") = photo ]] || fail "retained backup lost data"
echo "release-backup: OK"
