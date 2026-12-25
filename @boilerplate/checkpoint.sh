#!/bin/bash
# CODEPAD icon: mdi-source-repository
# CODEPAD hint: Version, commit and publish a snapshot without restarting
# CODEPAD popup: false
## Checkpoint — the operator verb: bump the version, commit a dereferenced
## snapshot, then publish when an upstream is configured. Never restarts.
##
##   ./checkpoint.sh                      the root wrapper sources this file
##   ./checkpoint.sh --minor              framework checkout: step the minor, reset the patch
##
## Without an argument the framework patch steps (0.4.354 → 0.4.355) and an
## instance steps its revision. `--minor` steps the framework's middle number
## and resets the patch (0.4.354 → 0.5.0), on an unchanged checkout too (the
## commit then holds the version alone). An instance (application) checkout
## refuses `--minor`: it has no minor of its own, its version follows the
## framework. The refusal changes nothing and publishes nothing. `--minor` is
## the only argument; there is no `--major`.
##
## Publication is git_push_if_needed: no upstream means nothing to publish and
## still succeeds; a failed push exits non-zero but leaves the commit in place.
## The deploy path keeps using `@boilerplate/commit.sh` (commit only, no network).

## The root wrapper sources this file without arguments, so bash hands it the
## wrapper's own "$@". Unknown arguments are rejected before anything acts.
BUMP="${1:-}"
if [[ $# -gt 1 || ( -n "$BUMP" && "$BUMP" != "--minor" ) ]]
then
    echo "unknown argument '$*' — usage: ./checkpoint.sh [--minor]" >&2
    exit 1
fi

## A deliberate administrator invocation drops privileges before loading project code.
if [[ $EUID -eq 0 ]]
then
    exec /usr/sbin/runuser -u codepad -- /bin/bash "${BASH_SOURCE[0]}" "$@"
fi

CWD="${WORKING_DIRECTORY:-$PWD}"
NODE_BIN="${NODE_BIN:-/bin/node}"
source @boilerplate/runtime.sh
bp_runtime_paths "$CWD" || exit 1
LOG="$RUNTIME_LOG/launcher.log"

source @boilerplate/lib.sh

checkpoint_status=0
## Status 2 is git_commit refusing the request before it touched anything; publishing
## an older unpublished commit then would be a change the operator did not ask for.
run git_commit ${BUMP:+"$BUMP"}
case $? in
    0) ;;
    2) exit 1 ;;
    *) checkpoint_status=1 ;;
esac
run git_push_if_needed || checkpoint_status=1

## The doctag thread never runs in a source container, so the assistants' skill copies are refreshed here.
## They are git-ignored; a blocked copy is reported and does not fail the checkpoint.
"$NODE_BIN" @boilerplate/tooling/sync-skills.mjs || echo "skill copies are not current (see above); the checkpoint is not affected" >&2

exit $checkpoint_status
