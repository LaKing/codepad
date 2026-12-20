#!/bin/bash
## Offline regression of the stage browser step (stage-browser-check.sh).
##   bash @boilerplate/tooling/test-stage-browser-check.sh <scratch-dir>
## A fake instance under <scratch-dir> whose @system-modules/playwright/tooling/browser-check.sh is a stub: it logs
## its working directory, NODE_BIN and each argument on a line of its own (`end` closes a call), prints the fixture's
## stdout and exits with the fixture's code; asked --list it prints the fixture's scenarios, marking those a
## selector picks by browser-check's own rule (name, module or bare name); a fixture line `<name> opt-in` is an opt-in
## scenario, listed with the `(opt-in)` suffix, and one with `absent` at the end requires a module that is not
## composed: never marked, its line ends with the reason. The instance's
## stage-node-env.sh exports a marker as NODE_BIN, so the log shows that the instance's own file was sourced. No browser, application or
## namespace is reachable: unprivileged, stage-enter.sh runs the command as the caller.
## Prints `stage-browser-check checks passed` on success. Driven by selftest-cli/selftest@worker/stage-browser-check-offline.mjs.
set -uo pipefail
TOOLING=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
scratch=${1:?usage: test-stage-browser-check.sh <scratch-dir>}
[ "$(id -u)" -ne 0 ] || { echo "run unprivileged: as root the script would enter real namespaces"; exit 1; }
mkdir -p "$scratch" && scratch=$(cd "$scratch" && pwd) || exit 1
inst=$scratch/instance
bare=$scratch/bare
calls=$scratch/calls.log
rm -rf "$inst" "$bare" "$calls"
mkdir -p "$inst/@boilerplate/tooling" "$inst/@system-modules/playwright/tooling" "$inst/fixture" "$bare/@boilerplate/tooling"
echo 'export NODE_BIN=/marker/node' > "$inst/@boilerplate/tooling/stage-node-env.sh"
cp "$inst/@boilerplate/tooling/stage-node-env.sh" "$bare/@boilerplate/tooling/stage-node-env.sh"
cat > "$inst/@system-modules/playwright/tooling/browser-check.sh" << STUB
#!/bin/bash
{ echo "cwd \$PWD"; echo "node \${NODE_BIN:-}"; for a; do echo "arg \$a"; done; echo end; } >> "$calls"
if [ "\${1:-}" = --list ]
then
    shift
    [ ! -f "$inst/fixture/list-exit" ] || exit "\$(cat "$inst/fixture/list-exit")"
    echo "browser-check: discovering"
    while read -r name kind absent
    do
        mark=" "
        note=
        if [ "\$kind" = absent ]; then kind= absent=absent; fi
        [ -z "\$kind" ] || note="  (opt-in)"
        [ -z "\$absent" ] || note="\$note  (requires the module gone)"
        for s; do if [ "\$s" = "\$name" ] || [ "\$s" = "\${name%%/*}" ] || [ "\$s" = "\${name#*/}" ]; then mark="*"; fi; done
        [ -z "\$absent" ] || mark=" "
        echo "\$mark \$name  /somewhere/\$name.mjs\$note"
    done < "$inst/fixture/scenarios"
    exit 0
fi
cat "$inst/fixture/stdout"
exit "\$(cat "$inst/fixture/exit")"
STUB
printf '%s\n' alpha/one alpha/two beta/three > "$inst/fixture/scenarios"

failed=0
pass() { echo "  ok   $1"; }
fail() { failed=1; echo "  FAIL $1"; printf '%s\n' "$2" | sed 's/^/       /'; }
expect() { local name="$1"; shift; if "$@"; then pass "$name"; else fail "$name" "rc=$rc"$'\n'"$out"$'\n'"-- calls:"$'\n'"$(cat "$calls" 2> /dev/null)"; fi; }
## <exit> <stdout> <root> <args…>: one run with the stub answering <stdout> and <exit>.
check() { echo "$1" > "$inst/fixture/exit"; echo "$2" > "$inst/fixture/stdout"; : > "$calls"; out=$(cd "$scratch" && bash "$TOOLING/stage-browser-check.sh" "${@:3}" 2>&1); rc=$?; }
## How many calls the stub logged.
called() { grep -c '^end$' "$calls"; }

check 0 "PASS playwright/smoke" "$inst" --report --deadline=1020 "two words"
expect "a passing check exits 0 and its output is the script's" bash -c '[ '"$rc"' -eq 0 ] && [ "$1" = "PASS playwright/smoke" ]' _ "$out"
expect "it starts from the instance root, whatever the caller's directory" grep -qx "cwd $inst" "$calls"
expect "the instance's own stage-node-env.sh gave it the pinned Node" grep -qx "node /marker/node" "$calls"
expect "every argument after the instance reaches browser-check.sh unchanged" bash -c '[ "$(grep "^arg " "$1" | paste -sd "|" -)" = "arg --report|arg --deadline=1020|arg two words" ]' _ "$calls"
check 0 "nothing selected" "$inst"
expect "no argument beside the instance sends none" bash -c '[ '"$rc"' -eq 0 ] && ! grep -q "^arg " "$1"' _ "$calls"
check 0 "PASS alpha/one" "$inst" --deadline=1020 alpha/one
expect "without --modules (the full suite, a named run) nothing asks for a rerun or skips a heavy scenario" bash -c '[ "$(grep "^arg " "$1" | paste -sd "|" -)" = "arg --deadline=1020|arg alpha/one" ]' _ "$calls"
check 1 "FAIL alpha/one" "$inst" --report
expect "a failed scenario's exit 1 is the script's, with the output" bash -c '[ '"$rc"' -eq 1 ] && [ "$1" = "FAIL alpha/one" ]' _ "$out"
check 2 "no browser" "$inst"
expect "exit 2 (the environment cannot run the check) passes through" test "$rc" -eq 2
check 0 "unused" "$bare" --report
expect "an instance that does not compose the playwright module is exit 2 with the reason, never a pass" bash -c '[ '"$rc"' -eq 2 ] && grep -q "does not compose @system-modules/playwright" <<< "$1" && ! [ -s "$2" ]' _ "$out" "$calls"
check 0 "unused"
expect "no instance is a usage error and runs nothing" bash -c '[ '"$rc"' -ne 0 ] && grep -q "usage: stage-browser-check.sh" <<< "$1" && ! [ -s "$2" ]' _ "$out" "$calls"

## The module drive: --list with the modules' names first, then exactly the marked scenarios of those modules.
check 0 "PASS alpha/one" "$inst" --deadline=5 --modules @some-modules/alpha other-modules/none
expect "--modules asks the instance which scenarios the modules have, by module name" bash -c '[ "$(grep -v "^cwd \|^node " "$1" | head -n 4 | paste -sd "|" -)" = "arg --list|arg alpha|arg none|end" ]' _ "$calls"
expect "then runs exactly those scenarios with --rerun-failed and --skip-heavy, after the arguments given before --modules" bash -c '[ '"$rc"' -eq 0 ] && [ "$(tail -n 6 "$1" | paste -sd "|" -)" = "arg --deadline=5|arg --rerun-failed|arg --skip-heavy|arg alpha/one|arg alpha/two|end" ] && [ "$2" = "PASS alpha/one" ]' _ "$calls" "$out"
expect "that is two calls: the listing and the run" test "$(called)" -eq 2
check 1 "FAIL alpha/one" "$inst" --modules col/alpha
expect "--modules: a failed scenario's exit 1 is the script's" test "$rc" -eq 1
check 1 "unused" "$inst" --deadline=5 --modules col/none col/other
expect "--modules: modules without a scenario are one PASS line and exit 0, with no scenario run" bash -c '[ '"$rc"' -eq 0 ] && grep -q "^PASS browser/no-scenarios — no browser scenario belongs to none other$" <<< "$1" && [ "$2" -eq 1 ]' _ "$out" "$(called)"
check 1 "unused" "$inst" --modules col/two
expect "--modules: a module named like another module's scenario selects nothing" bash -c '[ '"$rc"' -eq 0 ] && grep -q "^PASS browser/no-scenarios" <<< "$1" && [ "$2" -eq 1 ]' _ "$out" "$(called)"
echo 2 > "$inst/fixture/list-exit"
check 0 "unused" "$inst" --modules col/alpha
expect "--modules: an instance that cannot list (exit 2) is not a pass and runs nothing" bash -c '[ '"$rc"' -eq 2 ] && [ "$1" -eq 1 ]' _ "$(called)"
rm -f "$inst/fixture/list-exit"
## An opt-in scenario (browser-scenarios/opt-in/): run by its own module's drive only, also when that module is the runner.
printf '%s\n' alpha/one "gamma/four opt-in" "playwright/long opt-in" playwright/smoke > "$inst/fixture/scenarios"
check 0 "PASS gamma/four" "$inst" --modules col/gamma
expect "--modules: its own module runs the opt-in scenario" bash -c '[ "$(tail -n 2 "$1" | paste -sd "|" -)" = "arg gamma/four|end" ] && [ "$2" -eq 2 ]' _ "$calls" "$(called)"
check 0 "PASS alpha/one" "$inst" --modules col/alpha
expect "--modules: another module's drive does not run it" bash -c '[ "$(tail -n 2 "$1" | paste -sd "|" -)" = "arg alpha/one|end" ]' _ "$calls"
check 0 "PASS playwright/smoke" "$inst" --modules @system-modules/playwright
expect "--modules: the playwright drive runs playwright's own scenarios, its opt-in one included, and no other module's opt-in one" bash -c '[ "$(tail -n 3 "$1" | paste -sd "|" -)" = "arg playwright/long|arg playwright/smoke|end" ]' _ "$calls"
printf '%s\n' "app/job-case opt-in" playwright/smoke "vite-hmr/include-change-fixture-restart opt-in" vite-hmr/live-channel-replacement > "$inst/fixture/scenarios"
check 0 "PASS playwright/smoke" "$inst" --modules @system-modules/playwright @vue-modules/vite-hmr
expect "--modules: playwright with vite-hmr runs their scenarios, never an application's opt-in one" bash -c '[ "$(tail -n 4 "$1" | paste -sd "|" -)" = "arg playwright/smoke|arg vite-hmr/include-change-fixture-restart|arg vite-hmr/live-channel-replacement|end" ]' _ "$calls"
printf '%s\n' alpha/one "vite-hmr/include-change-fixture-transitive opt-in" vite-hmr/live-channel-replacement > "$inst/fixture/scenarios"
for demo in @hello-modules/include-change-demo@dev @hello-modules/include-change-demo-page@dev
do
    check 0 "PASS vite-hmr/include-change-fixture-transitive" "$inst" --modules "$demo"
    expect "--modules: $demo runs vite-hmr's opt-in scenario only" bash -c '[ "$(tail -n 2 "$1" | paste -sd "|" -)" = "arg vite-hmr/include-change-fixture-transitive|end" ] && [ "$2" -eq 2 ]' _ "$calls" "$(called)"
done
printf '%s\n' alpha/one "vite-hmr/live absent" vite-hmr/other > "$inst/fixture/scenarios"
check 0 "PASS vite-hmr/other" "$inst" --modules @vue-modules/vite-hmr
expect "--modules: a scenario whose required module is not composed is not run, and its skip line is shown" bash -c '[ '"$rc"' -eq 0 ] && [ "$(tail -n 2 "$1" | paste -sd "|" -)" = "arg vite-hmr/other|end" ] && grep -qx "skipped by design: vite-hmr/live requires the module gone" <<< "$2"' _ "$calls" "$out"
printf '%s\n' alpha/one "vite-hmr/live absent" "vite-hmr/fixture opt-in absent" "vite-hmr/other opt-in" > "$inst/fixture/scenarios"
check 0 "PASS vite-hmr/other" "$inst" --modules @hello-modules/include-change-demo@dev
expect "--modules: the demo's drive never names an opt-in scenario whose required module is not composed" bash -c '[ '"$rc"' -eq 0 ] && [ "$(tail -n 2 "$1" | paste -sd "|" -)" = "arg vite-hmr/other|end" ] && [ "$(grep "^skipped" <<< "$2")" = "skipped by design: vite-hmr/fixture requires the module gone" ]' _ "$calls" "$out"
check 0 "PASS alpha/one" "$inst" --modules col/alpha
expect "--modules: another module's left out scenario is not shown" bash -c '[ '"$rc"' -eq 0 ] && ! grep -q "^skipped" <<< "$2" && grep -qx "arg alpha/one" "$1"' _ "$calls" "$out"
printf '%s\n' alpha/one "gamma/four opt-in" playwright/smoke > "$inst/fixture/scenarios"
check 1 "unused" "$inst" --modules col/four
expect "--modules: a module named like the opt-in scenario selects nothing" bash -c '[ '"$rc"' -eq 0 ] && grep -q "^PASS browser/no-scenarios" <<< "$1"' _ "$out"
printf '%s\n' alpha/one alpha/two beta/three > "$inst/fixture/scenarios"
check 0 "unused" "$inst" --deadline=5 --modules
expect "--modules without a filter is a usage error (64) and runs nothing" bash -c '[ '"$rc"' -eq 64 ] && ! [ -s "$1" ]' _ "$calls"

rm -rf "$inst" "$bare" "$calls"
[ "$failed" -eq 0 ] && echo "stage-browser-check checks passed"
exit "$failed"
