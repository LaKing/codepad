#!/bin/bash
# Native development only. No global installation, launch service, system certificate or port change.
set -euo pipefail
umask 077
fail() { echo "Mac installer: $*" >&2; exit 1; }
framework=$(cd -P "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd -P)
[[ $(uname -s) == Darwin && $EUID != 0 && -O $framework ]] || fail "requires a user-owned framework on macOS"
source "$framework/@boilerplate/platform/paths.sh"
check=false
app=""
from=""
while [[ $# -gt 0 ]]
do
    case "$1" in
        --check) check=true; shift ;;
        --app) [[ $# -ge 2 && -z $app ]] || fail "choose one application"; app=$2; shift 2 ;;
        --export-app) [[ $# -ge 3 && -z $app ]] || fail "expected checkout and new directory"; from=$2; app=$3; shift 3 ;;
        *) fail "usage: ./platform/darwin/install.sh [--check] [--app DIR | --export-app CHECKOUT NEW_DIR]" ;;
    esac
done
if [[ -n "$from" ]]
then
    [[ $check == false && -d $from && ! -e $app && ! -L $app ]] || fail "export needs an existing checkout and a new destination"
    from=$(cd -P "$from" && pwd)
    app="$(cd -P "$(dirname "$app")" && pwd)/$(basename "$app")"
elif [[ -n "$app" ]]
then
    app=$(cd -P "$app" && pwd)
fi
for dir in "$framework" "${app:-$framework}"
do
    [[ $dir != *[!A-Za-z0-9_./-]* && ${#dir} -le 65 ]] || fail "use a short path without spaces for $dir"
done
cd "$framework"
if [[ $check == true ]]
then
    /bin/bash @boilerplate/platform/toolchain.sh --check
else
    /bin/bash @boilerplate/platform/toolchain.sh --install
fi
bp_darwin_paths
if [[ -n "$from" ]]
then
    node @boilerplate/platform/export-app.mjs "$from" "$app"
elif [[ -n "$app" ]]
then
    if [[ $check == true ]]; then action=--check; else action=--apply; fi
    node @boilerplate/platform/link.mjs "$action" "$app"
fi
cd "${app:-$framework}"
if [[ $check == true ]]
then
    exec /bin/bash @boilerplate/platform/macos.sh check
fi
/bin/bash @boilerplate/platform/macos.sh prepare
echo "Start with: cd $PWD && /bin/bash @boilerplate/platform/macos.sh start"
