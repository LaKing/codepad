#!/bin/bash
# Native development only. Run from a fresh framework or application project root.
set -euo pipefail
umask 077
fail() { echo "macOS: $*" >&2; exit 1; }
[[ $(uname -s) == Darwin ]] || fail "requires Darwin"
[[ $EUID != 0 && -O . && -f @boilerplate/version ]] || fail "run from your user-owned checkout"
source @boilerplate/platform/tooling.sh
action=${1:-check}
if [[ $# -gt 0 ]]; then shift; fi
case "$action" in
    check|prepare|start|doctor|selftest|cycle) [[ $# == 0 ]] || fail "unexpected argument" ;;
    ready|browser) ;;
    *) fail "usage: /bin/bash @boilerplate/platform/macos.sh check|prepare|start|ready|doctor|selftest|browser|cycle" ;;
esac
export NODE_ENV=development MONGOSH_DISABLE_TELEMETRY=1
for tool in xcrun node npm jq openssl
do
    command -v "$tool" >/dev/null || fail "missing $tool"
done
[[ $(node -p 'process.platform') == darwin ]] || fail "requires native Node"
[[ $(node -p 'process.versions.node.split(".")[0]') == "$(cat @boilerplate/node-version)" ]] || fail "select the pinned Node version on PATH"
NODE_BIN="$(command -v node)"
export NODE_BIN
root=$(pwd -P)
framework=$(cd -P @boilerplate/.. && pwd -P)
[[ -O $framework && $root != *[!A-Za-z0-9_./-]* ]] || fail "use a short, user-owned project path without spaces"
if [[ $framework != "$root" ]]
then
    node @boilerplate/platform/link.mjs --check "$root"
fi
for link in @*
do
    [[ -L $link ]] || continue
    [[ -d $link && $link -ef "$framework/$link" ]] || fail "unresolved or mixed framework link $link"
done
if [[ -f @installation-modules/mongodb/runtime.sh ]]
then
    for tool in mongod mongosh
    do
        "$tool" --version >/dev/null || fail "missing or broken $tool"
    done
    (ulimit -n "${MONGODB_NOFILE_LIMIT:-64000}") || fail "open-file limit too low for MongoDB"
    socket="$root/runtime/processes/mongodb/mongod.sock"
    (( ${#socket} <= 103 )) || fail "shorten the checkout path for MongoDB"
fi
if [[ $action == prepare ]]; then bash @boilerplate/platform/build-darwin.sh; fi
source @boilerplate/platform/host.sh
bp_host_prepare
case "$action" in
    cycle) exec "$NODE_BIN" @boilerplate/tooling/test-darwin-lifecycle.mjs ;;
    ready) exec "$BASH" @boilerplate/tooling/ready.sh "$@" ;;
    doctor|selftest|browser)
        bash @boilerplate/tooling/ready.sh
        node @boilerplate/platform/doctor.mjs --live
        if [[ $action == doctor ]]; then exit 0; fi
        exec "$BASH" @boilerplate/platform/selftest.sh "$action" "$@"
        ;;
esac
node --preserve-symlinks --preserve-symlinks-main @boilerplate/tooling/test-platform.mjs
if [[ $action == prepare ]]
then
    node @boilerplate/platform/prepare.mjs --install
    if [[ -d @system-modules/mcp-server && ! -e secrets/mcp-local-token.json ]]
    then
        node @boilerplate/tooling/mcp-token.mjs provision "$root"
    fi
    bash @installation-modules/certificates/ensure.sh "$root/runtime/cert"
fi
node @boilerplate/platform/prepare.mjs --verify
if [[ $action == start ]]
then
    if [[ -z ${SERVER_PORT:-} ]]; then SERVER_PORT=$(node @boilerplate/platform/doctor.mjs --port); fi
    export SERVER_PORT
    echo "Local development HTTPS https://login.bp.localhost:$SERVER_PORT/"
    exec "$BASH" @boilerplate/starter.sh
fi
bash @boilerplate/tooling/dependencies.sh verify
echo "Native prerequisites verified for $root"
