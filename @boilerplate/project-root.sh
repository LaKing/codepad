#!/bin/bash

## "Am I standing on a Boilerplate project root?" — ONE definition, sourced by
## every script that must answer it before it writes into or deletes from a
## directory it was merely pointed at.
##
## THE MARKER IS `@boilerplate/version`, and nothing else. It is present in
## every deployment shape — a source checkout tracks it, and `apply_uplink`
## links the whole `@boilerplate` collection (setuplib.sh:742-746), so an
## uplinked runtime directory reaches it through that one symlink. The owner
## ruled this marker in project-root-marker/006.clarified: a directory holding
## `@boilerplate/version` IS a Boilerplate project root, because that is
## precisely the shape the uplink creates.
##
## What reads it, and what each does when it is absent (AC1 — stated as
## measured, not as asserted; every reader is fail-soft, so "the boot dies
## without it" would be the next reader's wrong turn):
##
##   @boilerplate/starter.sh:56-72   composed_version() — THE file the systemd
##                                   unit executes (install.sh:164). Absent:
##                                   `cat 2>/dev/null` yields "", the boot logs
##                                   `STARTER ` with no version.
##   @vue-modules/vite/run@builder/build.mjs:76
##                                   a build-fingerprint INPUT. Absent:
##                                   fileChecksum returns "" (build.mjs:45-51),
##                                   so the fingerprint silently stops
##                                   discriminating framework bumps.
##   @boilerplate-general/environmental-constants/ß.FRAMEWORK_VERSION.mjs
##                                   ß.BUILD_VERSION's framework component.
##                                   Absent: "0.0.0".
##   @boilerplate/lib.sh:161         composed_version() for the operator
##                                   scripts. Absent: "".
##   setuplib.sh:192                 deploy_composed_version. Absent: "".
##
## WHY A GUARD AT ALL. These callers create `<dir>/mongodb`, and wipe-var.sh
## deletes `<dir>/var` recursively. An unverified `cd` in front of a recursive
## delete is how a displaced copy ends up pointed at the system `/var`. None of
## `/`, `/tmp`, `/var` or `$HOME` carries `@boilerplate/version`, so every one
## of them refuses here exactly as it did under the previous condition.
##
## WHAT CHANGED, AND WHY IT IS NOT WEAKER (AC3). The previous condition also
## required a root `restart.sh` — a four-line operator convenience script the
## runtime never executes, which `apply_uplink` never places. That term
## discriminated nothing the marker does not, and it is what refused a
## legitimate framework-only deployment its database and looped its service
## forever. The residual it accidentally covered — a whole `@boilerplate`
## collection copied into an unrelated project that also has a `var/` beside it
## — is explicitly accepted on the record (006.clarified, "the residual,
## explicitly accepted"). `wipe-var.sh` keeps its own additional `-d var` term.
##
## PURE EXISTENCE TEST. Nothing here is sourced, executed, or read for content.
##
## SOURCE IT BY THE SCRIPT'S OWN PHYSICAL LOCATION, never by the candidate
## root: the untrusted directory must not get to supply its own guard. Always
## with `|| exit 1`, so a missing helper fails closed:
##
##   SCRIPT_DIRECTORY=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
##   source "$SCRIPT_DIRECTORY/../../@boilerplate/project-root.sh" || exit 1
##   require_project_root "$PROJECT_ROOT" || {
##       echo "<this caller's own refusal line>" >&2
##       project_root_missing_report
##       exit 1
##   }
##
## The caller prints its OWN first line — those texts are documented contracts
## (module.md's provision refusal among them) — and this file supplies only the
## detail that names what was actually missing. The old message said only that
## the directory "is not a Boilerplate project root", which sent the operator
## looking at the project root for the whole of an outage whose cause was one
## optional file.
##
## Inert at source time; safe under `set -euo pipefail` and under plain `set -u`.

## The closed marker set. The selftest
## @system-modules/tester@dev/selftest@worker/project-root-marker.mjs parses
## THIS array, so it is the single source of truth in both directions.
PROJECT_ROOT_MARKERS=("@boilerplate/version")

## Filled by the last require_project_root call; read by
## project_root_missing_report. Declared here so a report before any check is
## empty rather than unbound.
PROJECT_ROOT_MISSING=()

require_project_root()
{
    local candidate="${1:-}"
    local marker

    PROJECT_ROOT_MISSING=()

    if [[ -z "$candidate" ]]
    then
        PROJECT_ROOT_MISSING=("(no directory given)")
        return 1
    fi

    for marker in "${PROJECT_ROOT_MARKERS[@]}"
    do
        if [[ ! -f "$candidate/$marker" ]]
        then
            PROJECT_ROOT_MISSING+=("$candidate/$marker")
        fi
    done

    ((${#PROJECT_ROOT_MISSING[@]} == 0))
}

project_root_missing_report()
{
    local missing

    for missing in ${PROJECT_ROOT_MISSING[@]+"${PROJECT_ROOT_MISSING[@]}"}
    do
        echo "  missing marker: $missing" >&2
    done
}
