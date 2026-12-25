#!/bin/bash
## devpanel's modules tier, test step: the affected modules' selftests in the running stage instance through its
## selftest CLI, on EVERY thread of the instance (each thread registers only its own selftest@<thread> and
## selftest/ files, so one socket never holds a module's whole set). Called by testDrive.modules.test as
##   bash @boilerplate/tooling/stage-module-selftest.sh <instance> <starter> <filter> [<filter>...]
## One filter per call is the form devpanel's {{filter}} gives today; several make ONE pass over the threads for
## the whole selection, so a failure in one module never hides the others' results.
## This script reads the arguments and builds the report; stage-selftest-run.mjs makes the requests.
## A filter is <collection>/<module> or a core directory; test keys are <module>/<name> (no collection) and the
## CLI matches a substring, so the module's name with a slash is sent. A filter no thread has a test for (a
## root-only change, a module without selftests) is one passed entry saying so; the tree-wide guards still run.
## Per thread: a thread whose runner lists the "filters" feature (ß.selftest.features, read over eval) gets ONE
## request for every filter, with --skip-heavy (heavy tests are reported SKIP with their reason; the full suite
## runs them), --first=<key> for each of its tests with an unresolved failure (their modules start first), and
## --progress=<file>: each result is printed as `<thread>: PASS|FAIL|SKIP <key> (<ms>ms)` the moment it is known.
## Inside the thread the runner's own scheduler runs modules side by side under its exclusivity rules
## (@boilerplate-loaders/selftest/include/schedule.mjs). A filter or --tests drive asks the threads one after
## another, so no test runs on two threads at once. An older thread (no features) gets one
## plain request per filter, as before. No --everywhere: this loop already reaches the representative thread of
## a `once` test, and --everywhere on every thread ran each such test once per role member.
## runtime/modules-tier/selftest-failed.tsv names each failure until its test passes, also across drives that do not
## select that module. Threads with an unresolved failure of a module of this drive are asked first.
## Tree-wide guards: in filter mode a thread listing the "tree-wide" feature also gets --tree-wide, so every
## `treeWide` test that is neither heavy nor ownDriveOnly runs in every module drive, root-only ones included; a thread without it is not asked
## when no filter is left (it would run everything). The summary names the guards run outside the filters with their
## time (and when they pass the ~20 s budget) and flags a failed guard as possibly inherited from the committed
## tree (stage-selftest-report.mjs).
## The output ends with the drive's selftest report in the format devpanel reads (report: selftest,
## baseline-failures.mjs): a line `== <path>/selftest.report` and then a JSON array of {test, error?, skipped?,
## reason?, ms?, thread?} built from the CLI's lines (stage-selftest-report.mjs). Any FAIL exits 1.
## Runs as the tier's account (root over SSH); the CLI runs as codepad, for a dynamic instance inside its unit's
## namespaces (stage-enter.sh). Unprivileged (test-stage-module-selftest.sh)
## it runs as the caller.
## The whole suite: `stage-module-selftest.sh <instance> <starter> --all` (devpanel's full verification on a stage
## instance of its own, testDrive.modules.instance.fullSuite.test). No filter is sent and no --skip-heavy, so every
## thread runs everything it registers, heavy tests included; the previous drive's failures are neither read nor
## ordered first (their record is runtime/modules-tier/full-suite-failed.tsv, kept apart from the tier's). The
## report has the same format. Pitfall: a task thread (tester, doctag) exits when its task ends, also in the middle of a
## request, so --all never asks one: the output names it as not running, or as running and not asked. Only the lifecycle
## the thread itself declares decides this; every other thread that answered and is gone later is a failure. The
## tester's own tests (selftest@tester) run only in a boot run, which a stage instance has off, so the whole suite on an
## instance does not hold them. --all takes no filter beside it.
## A caller with two isolated instances of one snapshot can add --partition=worker on one and --partition=others
## on the other. Each lists every service thread first. Only the caller can prove coverage from both outputs.
## A partial result uses selftest.partition, never selftest.report (see stage-instances.md).
## --all overlaps only tests that declare themselves independent (`isolated`), in each module's registration order:
## the isolated tests before a module's first other test on up to STAGE_SELFTEST_JOBS threads (1-16, default 4), then
## everything else one thread at a time, then the isolated tests after a module's last other test on as many threads
## again. A thread without the "ordered-phases" feature, or with `lanes: 1`, gets one whole request in the middle part.
## STAGE_SELFTEST_JOBS=1 sends each selected thread one whole request, one after another.
## The same limit bounds read-only CLI probes in all modes. Filters and --tests still run the tests on one thread
## at a time. A thread absent at an early probe in the same batch gets another probe at its turn.
## The stop rule (--all only; the other modes ask the next thread whatever the last one left): new work starts only when
## no test body runs on any thread that was asked. A thread that is busy before the first request is waited for within
## the 20 minutes below. A body that outlives its request (past its deadline and its grace) ends the drive: active
## requests finish, nothing more starts, and the exit is 1 with `FAIL <thread>/(not-idle)` naming the body. Each thread
## with tests that did not run gets one `FAIL <thread>/(not-run)` that lists them. That entry is no test key: a rerun
## with `--tests` from the recorded failures stays red until the whole suite runs again.
## A reply without the CLI's closing line is `FAIL <thread>/(incomplete)`, never a pass. --all ends with `timing:` lines;
## `stage-selftest-evidence.mjs compare` compares the saved outputs of two runs (exit 3 = incomplete, not equal).
## The first probe of a thread: a refused or broken (EPIPE) connection means "not running, skipped". Any other incomplete
## reply is asked again 3 times, then it is `FAIL <thread>/(incomplete)`, with --all `(not-idle)`: nothing starts then.
## A service that answered its probe and then refuses a filtered or named test request fails the drive.
## INT, TERM and HUP: nothing more starts, each running request is told to start no further test, and the drive ends
## (exit 128 + signal) when each thread has answered and runs no test body of this drive, earlier requests included.
## There is no time limit: what it waits for is printed every 30 s. A thread whose process is gone by then is
## `FAIL <thread>/(cleanup-unproved)`.
## Pitfall: SIGKILL on this script or the runner cannot be handled. It leaves the progress file and, on a thread without
## the "cancel" feature, the prepared signal (stage-selftest-remote.mjs); the running tests go on.
## Stored results: `--results=<file>` before the filters (module-results.mjs, incremental-selftests.md "Stored results").
## A module of the filters whose stored result is valid for this instance's tree is left out, each of its tests is
## one SKIP entry with `reused`, and the tree-wide guards still run. What the drive proved is printed before the report as
## `== <path>/module.testresults` and one JSON line, or null when nothing could be compared. Only the caller stores it.
## A module with a test that skipped itself (ß.selftest.skip) is not in that line: not failed, and without a record. The
## summary says `no stored result for <module>: skipped itself: …`. Such a skip resolves no failure in selftest-failed.tsv, so no drive
## reuses an older result of the module before it passes.
## Named tests: `stage-module-selftest.sh <instance> <starter> --tests <key> [<key>...]` (devpanel's rerun of a
## full-suite failure alone). Each key is a test key as reported (<module>/<name>) and is sent as given, with the
## runner's exact-match prefix (`=<key>`, @boilerplate-loaders/selftest/include/select.mjs), never reduced to a
## module filter: `service/service-fox-technician` selects that test and not `service-fox-technician/`. As with
## --all there is no --skip-heavy (a named heavy test runs) and no --first; failures go to
## runtime/modules-tier/named-tests-failed.tsv. A key no running thread reports a line for is a FAIL entry, never
## a pass or a skip. An older thread (no features) has no exact match, so it is not asked and the failure names it.
## After a restart the tester thread's boot suite may hold the runner ("(suite-busy)"):
## retried per thread for up to 20 minutes in all; an instance whose config/selftest-runner.json says
## "boot": false has no boot run. A thread whose socket refuses the connection (an exited task thread such as
## doctag) is skipped. The script ships in the candidate tree: a fix reaches only runs started after it.
set -euo pipefail
instance=${1:?instance root}; starter=${2:?starter name}; shift 2
usage="usage: stage-module-selftest.sh <instance> <starter> [--results=<file>] <filter> [<filter>...] | --all | --tests <key> [<key>...]"
[ $# -ge 1 ] || { echo "$usage" >&2; exit 2; }
results=""
if [[ "$1" = --results=* ]]
then
    results=${1#--results=}; shift
    [ $# -ge 1 ] && [[ "$1" != --* ]] || { echo "stage-module-selftest.sh: --results needs module filters" >&2; exit 2; }
fi
filters=("$@")
## mode: filter (devpanel's modules tier), all (the whole suite), named (exactly the --tests keys).
mode=filter
partition=""
names=()
if [ "$1" = --all ]
then
    if [ $# -eq 2 ] && [[ "$2" = --partition=worker || "$2" = --partition=others ]]
    then
        partition=${2#--partition=}
    elif [ $# -ne 1 ]
    then
        echo "stage-module-selftest.sh: --all takes no filter beside it" >&2; exit 2
    fi
    mode=all; filters=()
elif [ "$1" = --tests ]
then
    shift
    [ $# -ge 1 ] || { echo "$usage" >&2; exit 2; }
    for k
    do
        ## A key starting with - would reach the CLI as a flag; whitespace cannot be in a key or a report line.
        case "$k" in -*|*[[:space:]]*|'') echo "stage-module-selftest.sh: not a test key: '$k'" >&2; exit 2;; esac
        printf '%s\n' "${names[@]}" | grep -qxF -- "$k" || names+=("$k")
    done
    mode=named; filters=()
elif [[ " $* " == *" --partition="* ]]
then
    echo "stage-module-selftest.sh: --partition requires --all" >&2; exit 2
fi
jobs=${STAGE_SELFTEST_JOBS:-4}
[[ "$jobs" =~ ^([1-9]|1[0-6])$ ]] || { echo "stage-module-selftest.sh: STAGE_SELFTEST_JOBS is 1 to 16, got '$jobs'" >&2; exit 2; }
TOOLING=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
source "$instance/@boilerplate/tooling/stage-node-env.sh" "$instance"
state=$instance/runtime/modules-tier
failed_state=$state/selftest-failed.tsv
[ "$mode" != all ] || failed_state=$state/full-suite-failed.tsv
[ "$mode" != named ] || failed_state=$state/named-tests-failed.tsv
[ -z "$partition" ] || failed_state=$state/partition-$partition-failed.tsv
mkdir -p "$state"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
all=$work/lines
touch "$all"

request=()
[ -z "$partition" ] || request+=("--partition=$partition" "--inventory=$work/inventory")
for f in "${filters[@]}"
do
    case "$f" in
        core|.) printf -- '-\tPASS core/no-module-tests — a root-only change has no module selftests\n' >> "$all"; echo "PASS core/no-module-tests — a root-only change has no module selftests";;
        *) request+=("--key=$(basename "$f")/"); [ -z "$results" ] || request+=("--module=$f");;
    esac
done
[ -z "$results" ] || request+=("--results=$results" "--basis=$work/basis")
for k in "${names[@]}"; do request+=("--key==$k" "--name=$k"); done
## The failures of the other modules stay in the file, but order nothing here.
first=$work/first
touch "$first"
if [ "$mode" = filter ] && [ -s "$failed_state" ]
then
    for f in "${filters[@]}"; do grep -P "\t\Q$(basename "$f")/\E" "$failed_state" >> "$first" || true; done
fi
while IFS=$'\t' read -r _ test; do request+=("--first=$test"); done < "$first"
threads=()
for cli_path in "$instance"/runtime/processes/cli/"$starter".*
do
    [ -x "$cli_path" ] || [ -L "$cli_path" ] || continue
    threads+=("${cli_path##*/}")
done
## Threads named in those failures first, the rest in their usual order.
ordered=()
for t in "${threads[@]}"; do if cut -f1 "$first" | grep -qx "${t##*.}"; then ordered+=("$t"); fi; done
for t in "${threads[@]}"; do if ! printf '%s\n' "${ordered[@]}" | grep -qx "$t"; then ordered+=("$t"); fi; done
for t in "${ordered[@]}"; do request+=("--thread=$t"); done

## A signal may reach this shell alone, so it is passed on. Always as TERM: a background child of a non-interactive
## shell ignores INT until the runner has installed its handlers. Bash interrupts `wait` for a trap, so the wait is
## repeated until the runner, which does the cleanup, has ended; the report is still printed then.
runner=""; caught=0
pass_on()
{
    caught=$1
    [ -z "$runner" ] || kill -TERM "$runner" 2> /dev/null || true
}
trap 'pass_on 129' HUP; trap 'pass_on 130' INT; trap 'pass_on 143' TERM
started=$(date +%s)
"$NODE_BIN" "$TOOLING/stage-selftest-run.mjs" --mode="$mode" --jobs="$jobs" --instance="$instance" --tooling="$TOOLING" --state="$state" --lines="$all" "${request[@]}" &
runner=$!
[ "$caught" -eq 0 ] || pass_on "$caught"
status=0; wait "$runner" || status=$?
while kill -0 "$runner" 2> /dev/null; do status=0; wait "$runner" || status=$?; done
trap - INT TERM HUP
[ "$caught" -eq 0 ] || status=$caught

scope="modules tier"; what="for ${filters[*]}"
[ "$mode" != all ] || { scope="full suite"; what="on every running thread, heavy tests included"; }
[ -z "$partition" ] || { scope="selftest partition"; what="on $partition, heavy tests included"; }
[ "$mode" != named ] || { scope="named tests"; what="for ${names[*]}, heavy tests included"; }
echo "$scope: $(grep -cP '\tPASS ' "$all" || true) passed, $(grep -cP '\tFAIL ' "$all" || true) failed, $(grep -cP '\tSKIP ' "$all" || true) skipped $what in $(( $(date +%s) - started )) s"
## Every skip once more, unprefixed like the failures above, so a reviewer of the drive's result lines sees what
## did not run and why (a reported, not enforced, known-red offline gate is such a skip: tester@dev/offline-gates).
## A skip never sets the exit status.
grep -P '\tSKIP ' "$all" | cut -f2- | sort -u || true
"$NODE_BIN" "$TOOLING/stage-selftest-report.mjs" "$all" "$failed_state" --root="$instance" --summary="$work/guards" --basis="$work/basis" --records="$work/records" "${filters[@]}" > "$work/report.json"
cat "$work/guards"
if [ -n "$results" ]
then
    echo "== $instance/runtime/module.testresults"
    if [ -s "$work/records" ]; then cat "$work/records"; else echo null; fi
fi
if [ -n "$partition" ]
then
    echo "== $instance/runtime/selftest.partition"
    if [ -s "$work/inventory" ]
    then
        cat "$work/inventory"
    else
        echo null
        [ "$status" -ne 0 ] || status=1
    fi
else
    echo "== $instance/runtime/selftest.report"
fi
cat "$work/report.json"
exit "$status"
