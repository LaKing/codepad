#!/bin/bash
# Focused live development tests. Each test owns and cleans its fixture.
set -euo pipefail
[[ $(uname -s) == Darwin && ${NODE_ENV:-} == development ]] || exit 1
test_on()
{
    local thread="$1" filter="$2" result
    echo "Checking $thread $filter"
    result=$(bash @boilerplate/tooling/cli.sh "@$thread" selftest "$filter") || { echo "$result" >&2; return 1; }
    echo "$result"
    grep -Eq '^PASS ' <<<"$result" || { echo "No passing test for $filter" >&2; return 1; }
    grep -Eq '^[A-Za-z0-9_-]+: [1-9][0-9]* tests, 0 failed' <<<"$result" || return 1
}

extra=()
scenarios=(playwright/smoke logout/logout-clean vuetiform-files/files)
if [[ -f macos-checks.txt ]]
then
    while read -r thread name
    do
        [[ -n $thread && $thread != '#'* ]] || continue
        [[ $thread =~ ^[a-z][a-z0-9-]*$ && $name =~ ^[a-z][a-z0-9@-]*/[a-z0-9@_-]+$ ]] || { echo "Invalid macos-checks.txt entry" >&2; exit 1; }
        if [[ $thread == browser ]]; then scenarios+=("$name"); else extra+=("$thread:$name"); fi
    done < macos-checks.txt
fi
if [[ ${1:-} == browser ]]
then
    shift
    export BROWSER_CHECK_EXECUTABLE="${BROWSER_CHECK_EXECUTABLE:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
    [[ -x $BROWSER_CHECK_EXECUTABLE ]] || { echo "Set BROWSER_CHECK_EXECUTABLE to a Chromium browser" >&2; exit 1; }
    export BROWSER_CHECK_CONCURRENCY="${BROWSER_CHECK_CONCURRENCY:-1}"
    if [[ $# == 0 ]]; then set -- "${scenarios[@]}"; fi
    exec "$BASH" @system-modules/playwright/tooling/browser-check.sh "$@"
fi

bash @boilerplate/tooling/test-platform-shell.sh
node @boilerplate/tooling/test-macos-setup.mjs
node @boilerplate/tooling/test-platform-files.mjs
node @boilerplate/tooling/test-darwin-socket.mjs
for name in instance-ports mongodb-version-policy dependencies-tool dependencies-frontend-ownership dependency-locks unix-socket-paths config-lock-parent-death config-migration-lock boot-interrupted-by-shutdown shutdown-during-boot shutdown-runtime
do
    test_on worker "tester@dev/$name"
done
test_on login login/post-login-redirect
test_on login login-domains/handoff-port
test_on login locallogin/handoff-fallback
test_on login google-login/handoff-fallback
test_on worker mongodb/mongodb-auth-lifecycle
test_on admin permissions/public-route-declaration
test_on worker documentation/manual-release-only
test_on worker database/database-read
test_on worker database/legacy-id-remove
test_on worker database/remove-idempotency-contract
test_on worker vuetiform-files/
if [[ -d @sensor-modules/minew ]] && grep -q "^sensor[[:space:]]" runtime/processes/threads.list
then
    test_on sensor minew/
fi
for test in "${extra[@]}"
do
    test_on "${test%%:*}" "${test#*:}"
done
echo "Native selftests passed"
