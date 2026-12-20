#!/bin/bash

# uplink-boilerplate.sh — Full framework uplink for a new project.
# Creates whole-collection symlinks for every @-prefixed framework directory.
# Run from the destination project root after cloning or updating the framework:
# bash /srv/v4-devel/@boilerplate/tooling/uplink-boilerplate.sh
# BOILERPLATE_SRC overrides the framework source directory.

set -euo pipefail
shopt -s nullglob

SRC="${BOILERPLATE_SRC:-/srv/v4-devel}"

if [ ! -d "$SRC" ];
then
    echo "Source framework not found at $SRC" >&2
    echo "Set BOILERPLATE_SRC to the framework location" >&2
    exit 1
fi

link_whole()
{
    local source="$1"
    local name
    local current
    name="$(basename "$source")"

    if [ -L "$name" ];
    then
        current="$(readlink "$name")"
        if [ "$current" = "$source" ];
        then
            return
        fi
        echo "Replacing collection symlink: $name -> $current"
        rm "$name"
    elif [ -e "$name" ];
    then
        echo "Skipping $name (real file or directory exists)"
        return
    fi

    ln -s "$source" "$name"
    echo "Linked $name"
}

link_version()
{
    local target="@boilerplate/version"
    local current

    if [ -L version ];
    then
        current="$(readlink version)"
        if [ "$current" = "$target" ];
        then
            return
        fi
        echo "Replacing version symlink: version -> $current"
        rm version
    elif [ -e version ];
    then
        echo "Skipping version (real file or directory exists)"
        return
    fi

    ln -s "$target" version
    echo "Linked version"
}

for collection in "$SRC"/@*;
do
    [ -d "$collection" ] || continue
    link_whole "$collection"
done

link_version

echo "Done. Boilerplate framework symlinks are up to date."
