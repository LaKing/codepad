#!/bin/bash
## Prints the path of a new changelog entry file and creates its date folder:
##   changelog/<YYYY-MM-DD>/<stamp>-<random>[-<slug>].txt       the application's history, at the project root
##   @boilerplate/documentation/changelog/...                   the framework's, with --framework
## One file per change, written once by its author, never shared with another change.
##
## Decision: the name carries no version. Concurrent runs, each in its own copy of the tree, used to write the
## same `<date>/<version>.txt` and the second patch could not be applied. A UTC timestamp (to the second) plus
## 6 random hex digits cannot collide between copies, and nothing here can check another copy for existence.
## The version is attached later: git_commit (@boilerplate/lib.sh, run by checkpoint.sh and commit.sh) moves
## every pending entry into `<date>/<version>/` under the version it commits. The folder and the stamp are the
## same UTC instant, so names sort chronologically inside and across folders.
##
## Usage: bash @boilerplate/tooling/changelog-entry.sh [--framework] [--slug <words>] [project-root]
set -euo pipefail
framework=false
slug=""
while [[ $# -gt 0 ]]; do
    case "$1" in
        --framework) framework=true; shift ;;
        --slug) slug="${2:-}"; shift 2 ;;
        --*) echo "unknown option $1 — usage: changelog-entry.sh [--framework] [--slug <words>] [project-root]" >&2; exit 2 ;;
        *) break ;;
    esac
done
root=$(cd "${1:-$PWD}" && pwd -P)
## The framework checkout (root version IS @boilerplate/version) has only the framework's history.
if [[ "$(realpath -- "$root/version" 2> /dev/null)" == "$(realpath -- "$root/@boilerplate/version" 2> /dev/null)" ]]; then framework=true; fi
if $framework; then
    directory="$root/@boilerplate/documentation/changelog"
else
    directory="$root/changelog"
fi
## The slug only helps a reader; it is reduced to [a-z0-9-] so it is safe in any path.
slug=$(printf '%s' "$slug" | tr '[:upper:]' '[:lower:]' | tr -cs 'a-z0-9' '-' | sed 's/^-*//; s/-*$//' | cut -c1-40)
now=$(date -u +%s)
day=$(date -u -d "@$now" +%F)
stamp=$(date -u -d "@$now" +%Y%m%dT%H%M%SZ)
mkdir -p "$directory/$day"
while :; do
    random=$(od -An -N3 -tx1 /dev/urandom | tr -d ' \n')
    file="$directory/$day/$stamp-$random${slug:+-$slug}.txt"
    [[ -e "$file" ]] || break
done
echo "$file"
