#!/bin/bash
## The browser check of a stage instance: @system-modules/playwright's browser-check.sh started from the instance
## root, as codepad, with the instance's pinned Node, and for a dynamic instance inside its unit's namespaces
## (stage-enter.sh), where the instance's public port and CLI sockets are. Called by devpanel's full verification
## on a stage instance of its own (testDrive.modules.instance.fullSuite.browser) as
##   bash @boilerplate/tooling/stage-browser-check.sh <instance> [browser-check.sh arguments...]
## Every argument after the instance goes to browser-check.sh unchanged (scenario names, --list, --cleanup,
## --report, --deadline=<seconds>); its output and exit code are this script's: 0 every scenario passed, 1 a
## scenario failed, 2 the environment cannot run the check, 64 usage (@system-modules/playwright/module.md).
## A module drive: `stage-browser-check.sh <instance> [arguments...] --modules <filter> [<filter>...]` (devpanel's
## modules tier, testDrive.modules.browser with {{filters}}) runs only the scenarios of the named modules. A filter
## is <collection>/<module> as the tier sends it; the module's name selects. Everything after --modules is a filter,
## the arguments before it go to browser-check.sh. The instance is asked first (`--list`) which scenarios those
## modules have: none is one PASS line saying so and exit 0, because most modules have no scenario and browser-check
## itself fails a selector that matches nothing; otherwise exactly those scenarios run, by their <module>/<name>, their
## own opt-in ones included, and vite-hmr's opt-in scenarios when an include-change-demo* module is (see the --list
## step below). They run with --rerun-failed: a scenario that fails runs once more, alone, under the same deadline,
## and a pass then counts, named flaky. Decision: the runner owns the rerun, since only it holds the deadline, the
## browser and the cleanup ledger; a second invocation from here would launch Chromium again and split the deadline.
## The full suite (no --modules, no scenario named) gets the same rerun without a flag: the runner reruns an unnamed
## run by itself, so a caller that starts browser-check.sh directly gets it too (module.md, "Rerun of a failed
## scenario"). A run naming scenarios without --modules is not rerun. They also run with
## --skip-heavy: a scenario that declares `heavy` does not run and is one `SKIP <module>/<name> — heavy: <reason>` line,
## as stage-module-selftest.sh passes --skip-heavy for heavy selftests. Decision: the flag, not a filter here, because
## this script names the scenarios it runs, so the runner cannot tell a module drive from a named run by the names; the
## full suite and a run naming the scenario (no --modules) pass no flag and run it (module.md, "Heavy scenarios").
## The check that runs is the INSTANCE's own (<instance>/@system-modules/playwright), not this tree's: the
## scenarios belong to the code the instance runs. An instance that does not compose the module has no browser
## check: exit 2 with the reason, never a pass.
## Pitfall: the entered runner and its Chromium are not members of the unit's cgroup (stage-enter.sh). The unit's
## memory limit does not count them, a unit stop does not end them, and `stage-instance.sh destroy` refuses while
## one still has its working directory inside the instance. A caller with a timeout therefore passes
## --deadline=<seconds>, at least three minutes shorter than its own, so the runner ends, cleans up and reports
## by itself (module.md, "Overall deadline and SIGTERM").
## Runs as the tier's account (root over SSH); unprivileged (test-stage-browser-check.sh) it runs as the caller.
set -euo pipefail
instance=${1:?usage: stage-browser-check.sh <instance> [browser-check.sh arguments...] [--modules <filter>...]}; shift
TOOLING=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
source "$TOOLING/stage-enter.sh"
check=@system-modules/playwright/tooling/browser-check.sh
if [ ! -f "$instance/$check" ]
then
    echo "stage-browser-check.sh: $instance has no $check, so there is no browser check to run (the instance does not compose @system-modules/playwright)" >&2
    exit 2
fi
body='cd "$1" && source @boilerplate/tooling/stage-node-env.sh "$1" && exec bash "$2" "${@:3}"'
## <arguments…>: browser-check.sh from the instance root, entered.
run()
{
    stage_enter "$instance" bash -c "$body" _ "$instance" "$check" "$@"
}

args=(); modules=(); selecting=0
for a
do
    if [ "$selecting" -eq 1 ]; then modules+=("$(basename "$a")")
    elif [ "$a" = --modules ]; then selecting=1
    else args+=("$a")
    fi
done
if [ "$selecting" -eq 0 ]
then
    run "$@"
    exit
fi
[ ${#modules[@]} -ge 1 ] || { echo "stage-browser-check.sh: --modules needs at least one filter" >&2; exit 64; }
## --list marks the scenarios the selectors pick with `* <module>/<name>  <file>`; a module name that matches
## nothing is not an error there, and no browser is needed for it. A selector also matches a scenario's bare name
## (browser-check's rule), so only the marked scenarios whose module part is a named module are kept; named here, an
## opt-in scenario (browser-scenarios/opt-in/, its line ends `(opt-in)`) of that module runs, and no other module's:
## naming playwright (the runner) selects playwright's own scenarios only. Decision: an application's opt-in scenario
## runs only in its own module's drive or by name; pulling every opt-in scenario into the runner's drive put an
## application's ~270 s case beside the framework's and cut them at the drive's deadline. One module-to-module rule
## stays: a named include-change-demo* module (@hello-modules, the dev-only demo whose include and page vite-hmr's
## include-change fixtures edit and open) runs vite-hmr's opt-in scenarios, a rule of this tier, not a scenario's list.
listing=$(run --list "${modules[@]}")
demo=0
printf '%s\n' "${modules[@]}" | grep -q '^include-change-demo' && demo=1
## A scenario whose required module is not composed (its line ends `(requires the module …)`) is never named here, as
## naming its module is not naming it: it is shown as left out instead.
scenarios=()
while IFS= read -r line
do
    [[ "$line" =~ ^([*\ ])\ ([^[:space:]/]+)/([^[:space:]]+)\ \  ]] || continue
    marked=${BASH_REMATCH[1]} module=${BASH_REMATCH[2]} scenario=${BASH_REMATCH[2]}/${BASH_REMATCH[3]}
    requires=
    if [[ "$line" =~ ^(.*)\ \ \((requires\ the\ module\ .*)\)$ ]]
    then
        line=${BASH_REMATCH[1]}
        requires=${BASH_REMATCH[2]}
    fi
    optin=0
    [[ "$line" == *"  (opt-in)" ]] && optin=1
    named=0
    if printf '%s\n' "${modules[@]}" | grep -qxF -- "$module"; then named=1; fi
    if { [ "$named" -eq 1 ] && { [ "$marked" = "*" ] || [ -n "$requires" ]; }; } || { [ "$optin" -eq 1 ] && [ "$demo" -eq 1 ] && [ "$module" = vite-hmr ]; }
    then
        if [ -n "$requires" ]
        then
            echo "skipped by design: $scenario $requires"
        else
            scenarios+=("$scenario")
        fi
    fi
done <<< "$listing"
if [ ${#scenarios[@]} -eq 0 ]
then
    echo "PASS browser/no-scenarios — no browser scenario belongs to ${modules[*]}"
    exit 0
fi
run "${args[@]}" --rerun-failed --skip-heavy "${scenarios[@]}"
