#!/bin/bash
# Build in the physical framework checkout, even through an application's link.
set -eu
umask 077
[ "$(uname -s)" = Darwin ] || { echo "Requires macOS and Command Line Tools" >&2; exit 1; }
cd "$(dirname "$0")"
cd "$(pwd -P)/../.."
[[ -O . && $EUID != 0 ]] || { echo "Use a user-owned framework" >&2; exit 1; }
for dir in runtime runtime/processes runtime/platform runtime/platform/bin
do
    [[ ! -L "$dir" && ( ! -e "$dir" || ( -d "$dir" && -O "$dir" ) ) ]] || exit 1
done
source @boilerplate/platform/paths.sh
bp_darwin_paths
mkdir -p runtime/platform/bin runtime/processes
work=$(mktemp -d runtime/platform/build.XXXXXX)
trap 'rm -rf "$work"' EXIT
for tool in darwin-identity darwin-socket flock setsid; do
    xcrun clang -Wall -Wextra -Werror -O2 "@boilerplate/platform/$tool.c" -o "$work/$tool"
done
include=$(node -p "require('node:path').resolve(process.execPath, '../../include/node')")
[[ -r "$include/node_api.h" ]] || { echo "Missing node_api.h for the selected Node" >&2; exit 1; }
xcrun clang -Wall -Wextra -Werror -O2 -bundle -undefined dynamic_lookup -I"$include" \
    @boilerplate/platform/darwin-files.c -o "$work/darwin-files.node"
node -e 'require("./" + process.argv[1])' "$work/darwin-files.node"
"$work/darwin-identity" "$$" >/dev/null
"$work/flock" -n "$work/probe" true
"$work/setsid" true
# A linked running application holds its framework's shared dependency lease.
[[ ! -L runtime/processes/dependencies.lock ]] || exit 1
exec 8>>runtime/processes/dependencies.lock
"$work/flock" -n 8 || { echo "Framework dependencies in use, stop linked applications first" >&2; exit 1; }
mv -f "$work/darwin-identity" "$work/darwin-socket" "$work/darwin-files.node" runtime/platform/
mv -f "$work/flock" "$work/setsid" runtime/platform/bin/
