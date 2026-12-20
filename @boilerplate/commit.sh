#!/bin/bash
## Commit — and, on request, publish — WITHOUT touching the running application.
##
##   bash @boilerplate/commit.sh          commit only (the deploy path uses this)
##   bash @boilerplate/commit.sh push     commit, then publish to the upstream
##   ./commit.sh                          the root wrapper: commit + publish
##
## `push` is the only argument accepted; anything else is rejected before the
## script acts, rather than silently degrading into a commit-only pass.
##
## checkpoint.sh is the operator verb (commit + publish); this entry point is the
## deploy path's commit-only verb. Neither entry point restarts the application.
##
PUBLISH="${1:-}"

## Reject unknown arguments before any Git operation.
if [[ -n "$PUBLISH" && "$PUBLISH" != "push" ]]
then
	echo "unknown argument '$PUBLISH' — usage: bash @boilerplate/commit.sh [push]" >&2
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

commit_status=0
run git_commit || commit_status=1

if [[ "$PUBLISH" == "push" ]]
then
	run git_push_if_needed || commit_status=1
fi

exit $commit_status
