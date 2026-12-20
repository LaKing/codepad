#!/bin/bash
## Offline regression of the modules tier's lint step (stage-lint.sh).
##   bash @boilerplate/tooling/test-stage-lint.sh <scratch-dir>
## A fake instance under <scratch-dir> gives stage-node-env.sh (this Node) and an ESLint stub that logs its
## arguments. The candidate is <scratch-dir>/candidate: a link to every collection of this tree (`@*`), except
## @hello-modules, which is a copy. So the real gates, known-red list and tester verdict run over the real
## framework. The second case adds one module to that copy with an unlisted service-factory call.
## Decision: root files and runtime/ are not linked: the gates read collections only, and the scratch may be
## inside runtime/.
## Decision: the first case does not require a green tree; it requires that the gates ran and that the exit
## matches their last line. The boot test tester@dev/offline-gates owns the tree's verdict.
## Prints `stage-lint checks passed` on success. Driven by selftest-cli/selftest@worker/stage-lint-offline.mjs.
set -uo pipefail
TOOLING=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT=$(cd "$TOOLING/../.." && pwd)
scratch=${1:?usage: test-stage-lint.sh <scratch-dir>}
mkdir -p "$scratch" && scratch=$(cd "$scratch" && pwd) || exit 1
inst=$scratch/instance
cand=$scratch/candidate
calls=$scratch/calls.log
rm -rf "$inst" "$cand" "$calls"
mkdir -p "$inst/@boilerplate/tooling" "$inst/@system-modules/eslint/node_modules/eslint/bin" "$cand"
printf 'export NODE_BIN=%q\n' "$(command -v node)" > "$inst/@boilerplate/tooling/stage-node-env.sh"
printf 'require("fs").appendFileSync(%s, "eslint " + process.argv.slice(2).join(" ") + "\\n");\n' "'$calls'" > "$inst/@system-modules/eslint/node_modules/eslint/bin/eslint.js"
for entry in "$ROOT"/@*
do
    [ "$(basename "$entry")" = "@hello-modules" ] || ln -s "$entry" "$cand/"
done
(cd "$ROOT" && tar --exclude=node_modules -cf - @hello-modules) | (cd "$cand" && tar -xf -)

failed=0
pass() { echo "ok   $1"; }
fail() { echo "FAIL $1"; echo "$2" | sed 's/^/     /'; failed=1; }
expect() { local name="$1"; shift; if "$@"; then pass "$name"; else fail "$name" "$out"$'\n'"-- calls:"$'\n'"$(cat "$calls" 2> /dev/null)"; fi; }
drive() { : > "$calls"; out=$(cd "$cand" && bash "$TOOLING/stage-lint.sh" "$inst" "$@" 2>&1); rc=$?; }

drive gone/deleted.mjs
expect "only deleted paths: no files to lint, ESLint not started" bash -c 'grep -qx "no files to lint" <<< "$1" && [ ! -s "$2" ]' _ "$out" "$calls"
expect "the gates still run and the exit matches their verdict" bash -c 'last=$(tail -n 1 <<< "$1"); { [[ "$last" == "offline-gates OK ("*"--framework"* ]] && [ '"$rc"' -eq 0 ]; } || { [[ "$last" == "offline-gates FAILED ("* ]] && [ '"$rc"' -ne 0 ]; }' _ "$out"

mkdir -p "$cand/@hello-modules/stage-lint-probe"
printf '// @DOC Probe of test-stage-lint.sh: one service-factory call without its impose.\nexport default async function () {\n    return { probe: () => ß.database("probe") };\n}\n' > "$cand/@hello-modules/stage-lint-probe/module.mjs"
drive @hello-modules/stage-lint-probe/module.mjs
expect "ESLint gets the existing file with the instance's config" grep -q "^eslint --config $inst/@boilerplate/tooling/eslint.config.mjs --no-warn-ignored @hello-modules/stage-lint-probe/module.mjs$" "$calls"
expect "an unlisted service-factory call exits non-zero" test "$rc" -ne 0
expect "the gate is named with its own output line" bash -c 'grep -q "^RED service-factory-imposes — " <<< "$1" && grep -q "^  | @hello-modules/stage-lint-probe/module.mjs:3 ß.database(" <<< "$1"' _ "$out"
expect "the last line names it red" bash -c 'tail -n 1 <<< "$1" | grep -q "^offline-gates FAILED (red: .*service-factory-imposes"' _ "$out"

rm -rf "$inst" "$cand" "$calls"
[ "$failed" -eq 0 ] && echo "stage-lint checks passed"
exit "$failed"
