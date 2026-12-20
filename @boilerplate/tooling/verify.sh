#!/bin/bash
# CODEPAD icon: mdi-shield-check
## Framework operational verification: restart, wait for boot, scan the log
## for errors, run the smoke tests, and give a single verdict.
##
## Usage:
##   bash @boilerplate/tooling/verify.sh                 # full restart + verify everything
##   bash @boilerplate/tooling/verify.sh <thread>        # per-thread restart + verify
##   bash @boilerplate/tooling/verify.sh --no-restart    # verify the running system
##   add --from-boot to --no-restart for a fresh release instance with its own tester task report and boot log
##   add --live to a full restart to run every thread's suite again after the boot run
##
## A full restart's boot selftest run (the development-mode tester) already runs
## every thread's suite, so by default the live suites are NOT run a second time:
## that repeat doubled a ~35 minute verification. Per-thread and --no-restart runs
## have no boot run of their own and always run the live suites.
##
## An instance can switch the boot run off (config/selftest-runner.json "boot": false,
## @system-modules/tester@dev/include/bootRun.mjs): the tester then leaves selftest.off
## instead of a report, and a full restart says so and runs the live suites in its
## place. The tester thread's own tests run only in the boot run, so they do not run.

cd "$(dirname "${BASH_SOURCE[0]}")/../.." || exit 1

LIVE=0
FROM_BOOT=0
verification_directory=
release_log_prefix=
ARGS=()
for argument in "$@"
do
	if [[ "$argument" == "--live" ]]
	then
		LIVE=1
	elif [[ "$argument" == "--from-boot" ]]
	then
		FROM_BOOT=1
	else
		ARGS+=("$argument")
	fi
done
MODE="${ARGS[0]:-}"
if [[ $FROM_BOOT == 1 && ( $MODE != --no-restart || ${#ARGS[@]} != 1 ) ]]
then
    echo "--from-boot requires --no-restart" >&2
    exit 2
fi
source @boilerplate/tooling/verify-restart.sh || exit 1
## Overridable ONLY by --log-scan-check below, which exercises scan_log against a
## scratch directory (the same arrangement SINK_DIR has for --sink-window-check).
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/../runtime.sh" || exit 1
bp_runtime_paths "$PWD" || exit 1
RUN_LOG=$(node "$BP_RUNTIME_HELPER" current "$PWD" 2>/dev/null || true)
LOG="$RUN_LOG/project.log"
ESC=$(printf '\033')
RED_PATTERN="${ESC}\[(31|91)m"
## "IPC dropped": an undeclared send to a not-running thread is a real defect
## (best-effort sends declare delivery: "if-running" and are silent) — a
## normal boot must produce none.
## "rpc fanout: ... rejected": aggregate fanout excludes completed task
## threads by design, so any remaining rejection is a genuinely unreachable
## SERVICE — operationally relevant, and a verify failure.
CRASH_PATTERN="FATAL|SyntaxError| crashed |did not exit gracefully|giving up|IPC dropped|rpc.reply.dropped|rpc fanout: target .* rejected"
## A boxed đ/Đ report IS a failure diagnostic — that is the entire point of the
## determinator — but `đ` writes its box uncoloured, so RED_PATTERN never
## saw one and a genuine đ during a boot passed verification silently. The header is
## written from column 0 by ß.determinator.mjs, so the anchor is exact.
##
## NO EXEMPTIONS, tagged or untagged. The `test:<key>` tag sits AFTER the anchored
## prefix and proves PROVENANCE — which test was running — never EXPECTATION: a rule
## that ignored tagged boxes would let an unexpected product đ raised during a
## selftest pass, which is the same silence in a smaller room. An error a test
## EXPECTS is declared at its source with ß.selftest.captureErrors(), which collects
## the report instead of writing it, so it never reaches this scan at all.
BOX_PATTERN="^┏━━━ (đeterminate|ĐETONATE) "

starter()
{
	local exe name
	for exe in runtime/processes/cli/*
	do
        [[ -x "$exe" && ! -d "$exe" ]] || continue
		name="$(basename "$exe")"
		case "$name" in
			ipc-*) continue ;;
		esac
		echo "${name%%.*}"
		return 0
	done
	return 1
}

## Threads whose lifecycle is neither "task" nor "manual" must come up and stay up
required_threads()
{
	awk -F'\t' '$2 != "task" && $2 != "manual" { print $1 }' runtime/processes/threads.list 2> /dev/null
}

## Attempt symlinks of all non-manual threads (manual HMR threads legitimately start and stop inside selftests).
non_manual_attempts()
{
	local t
	for t in $(awk -F'\t' '$2 != "manual" { print $1 }' runtime/processes/threads.list 2> /dev/null | sort)
	do
		[[ -L "$RUN_LOG/threads/$STARTER.$t/current" ]] && printf '%s %s\n' "$t" "$(readlink "$RUN_LOG/threads/$STARTER.$t/current")"
	done
}

thread_ready()
{
	"runtime/processes/cli/$STARTER.$1" eval 'ß.READY' 2> /dev/null | grep -q true
}

thread_responds()
{
	"runtime/processes/cli/$STARTER.$1" eval 'ß.THREAD' > /dev/null 2>&1
}

## The BOOT selftest run has to finish before this script starts its own.
##
## The tester task signals READY and only THEN runs every thread's suite over
## RPC, so `wait_for_boot` returns while that run is still in flight — and
## `tests.sh` then drives the very same suites, on the same live threads, at the
## same time. Two concurrent runs are not two independent measurements: one
## test's live fixture is visible to the other run's assertions (a probe aid
## installed for the width of one call, a socket, a per-owner ledger row), and a
## thread's inbound RPC chain is serial, so a suite queued behind another suite
## trips the 30 s deadline and paints `rpc fanout: target <thread> rejected`
## across the log. Both look exactly like product defects and neither is one.
##
## The tester is a lifecycle task: it EXITS when its run completes, so "gone" is
## the completion signal. Waiting here — before the boot-window offset is taken —
## also puts the boot run's own output in the BOOT window, where it belongs, so
## its failures are scanned rather than landing after this script has finished.
##
## "Gone", though, is also true of a tester that exited BEFORE orchestrating, and
## of a deployment where no tester thread is configured at all — so the wait alone
## proves nothing about the run having happened. Its verdict is checked separately
## below (check_boot_selftest_report), because the tests it covers are covered
## NOWHERE ELSE: the tester thread's own suite is not in tests.sh's reach.
wait_for_boot_selftests()
{
	local deadline=$(($(date +%s) + ${1:-1800}))
	local t any
	while true
	do
		any=0
		for t in $(awk -F'\t' '$2 == "task" { print $1 }' runtime/processes/threads.list 2> /dev/null)
		do
			thread_responds "$t" && any=1
		done
		[[ $any -eq 0 ]] && return 0
		if [[ $(date +%s) -ge $deadline ]]
		then
			echo "TIMEOUT waiting for the boot selftest run to finish — refusing overlapping suites"
			return 1
		fi
		sleep 2
	done
}

## The boot run's OCCURRENCE, checked rather than assumed. The tester writes
## its attempt-local selftest.report as the last thing it does, so a report written after this
## run's restart began is proof that the run both happened and finished — and its
## own `failed` count is the verdict for the ~17 tests that live only in that
## pass. A missing or stale report means the coverage silently left the gate, and
## that is a verify failure, not a quiet omission.
##
## Exit 2 is the one exception: no fresh report, but a fresh selftest.off beside it.
## The tester writes that marker instead of running when config/selftest-runner.json
## says `boot: false` (@system-modules/tester@dev/include/bootRun.mjs), so the run was
## switched off, not lost; the caller runs the live suites in its place. A fresh
## report always wins over a marker.
check_boot_selftest_report()
{
	local since="$1"
	local report="$RUN_LOG/threads/$STARTER.tester/current/selftest.report"
	local marker="$RUN_LOG/threads/$STARTER.tester/current/selftest.off"
	local written failed total
	if { [[ ! -f "$report" ]] || [[ $(stat -c %Y "$report" 2> /dev/null || echo 0) -lt "$since" ]]; } && [[ -f "$marker" && $(stat -c %Y "$marker" 2> /dev/null || echo 0) -ge "$since" ]]
	then
		echo "boot selftest run: OFF BY CONFIGURATION (config/selftest-runner.json \"boot\": false) — live suites run instead; the tester thread's own tests do not run"
		return 2
	fi
	if [[ ! -f "$report" ]]
	then
		echo "NO BOOT SELFTEST REPORT ($report) — the boot selftest run did not happen"
		return 1
	fi
	written=$(stat -c %Y "$report" 2> /dev/null || echo 0)
	if [[ "$written" -lt "$since" ]]
	then
		echo "STALE BOOT SELFTEST REPORT ($report predates this run's restart) — the boot selftest run did not happen"
		return 1
	fi
	total=$(grep -m1 '"total"' "$report" | tr -dc '0-9')
	failed=$(grep -m1 '"failed"' "$report" | tr -dc '0-9')
	if [[ -z "$total" || -z "$failed" ]]
	then
		echo "UNREADABLE BOOT SELFTEST REPORT ($report has no total/failed) — the boot selftest verdict cannot be established"
		return 1
	fi
	if [[ "$failed" -ne 0 ]]
	then
		echo "BOOT SELFTESTS FAILED: $failed of $total (see $report)"
		return 1
	fi
	## The tester's own shutdown cut the run off (@system-modules/tester@dev/include/runVerdict.mjs): no test
	## failed, but the threads the report names did not finish, so it proves nothing about them.
	if grep -q '"interrupted": {' "$report"
	then
		echo "BOOT SELFTEST RUN INTERRUPTED by shutdown — no verdict: $total tests completed, 0 failed; unfinished threads in $report"
		return 1
	fi
	echo "boot selftest run complete: $total tests, 0 failed"
	return 0
}

# A private release instance runs the task's own suite during boot and the live suites by CLI afterwards.
# No other mode accepts the task-only file as evidence of a complete boot run.
check_tester_report()
{
    node --input-type=module - "$RUN_LOG/threads/$STARTER.tester/current/selftest.tester.report" <<'TESTER'
import fs from "node:fs";
const file = process.argv[2];
const r = JSON.parse(fs.readFileSync(file, "utf8"));
function validResult(item) {
    if (item?.thread !== "tester" || typeof item.test !== "string" || !item.test.trim()) return false;
    if (item.skipped === true) return item.pass === undefined;
    return item.pass === true && (item.skipped === undefined || item.skipped === false);
}
if (r.failed !== 0 || r.interrupted !== null || !Array.isArray(r.results) || r.results.length !== r.total || !r.results.every(validResult)
    || r.skipped !== r.results.filter((item) => item.skipped === true).length || r.total <= r.skipped
    || !Array.isArray(r.suites) || r.suites.length !== 1 || r.suites[0]?.thread !== "tester"
    || !Array.isArray(r.undeclaredRedLines) || r.undeclaredRedLines.length !== 0) {
    console.error("Missing, incomplete or failed tester suite:", file);
    process.exit(1);
}
console.log("tester task:", r.total, "tests,", r.skipped, "skipped, 0 failed");
TESTER
}

## The required threads the starter gave up on in the current run, one
## "  <thread> (<lifecycle>) — <reason>" line each; empty when there are none.
## The record and why every record in the current run is the current boot's:
## starter.mjs "Give-up record". Duplicated from ready.sh (gave_up_fact),
## including the re-check that RUN_LOG is still `current` after the read: a
## restart by someone else replaces the boot this script resolved, and that
## replaced boot's record must not fail the wait.
gave_up_threads()
{
	local file lines=""
	[[ -n "$RUN_LOG" ]] || return 0
	for file in "$RUN_LOG"/gave-up.*.list
	do
		[[ -f "$file" ]] || continue
		lines+=$(awk -F'\t' '$1 != "" && $2 != "task" && $2 != "manual" { print "  " $1 " (" $2 ") — " $3 }' "$file" 2> /dev/null)
		[[ -n "$lines" && "$lines" != *$'\n' ]] && lines+=$'\n'
	done
	[[ -n "$lines" ]] || return 0
	[[ "$("${NODE_BIN:-node}" "$BP_RUNTIME_HELPER" current "$PWD" 2> /dev/null)" == "$RUN_LOG" ]] || return 0
	printf '%s' "$lines"
}

## Wait until every required thread is READY and every ping-responsive
## thread (including booting task threads) is READY or gone. Fails at once
## when the starter gave up on a required thread: no wait can make it ready.
wait_for_boot()
{
	local deadline=$(($(date +%s) + ${1:-150}))
	local t ok gave
	while true
	do
		gave=$(gave_up_threads)
		if [[ -n "$gave" ]]
		then
			echo "GAVE UP — the starter gave up on required thread(s):"
			echo "$gave"
			return 1
		fi
		ok=1
		for t in $(required_threads)
		do
			thread_ready "$t" || ok=0
		done
		if [[ $ok -eq 1 ]]
		then
			for t in $(awk -F'\t' '{ print $1 }' runtime/processes/threads.list 2> /dev/null)
			do
				if thread_responds "$t" && ! thread_ready "$t"
				then
					ok=0
				fi
			done
		fi
		[[ $ok -eq 1 ]] && return 0
		if [[ $(date +%s) -ge $deadline ]]
		then
			echo "TIMEOUT waiting for threads to become ready:"
			for t in $(required_threads)
			do
				thread_ready "$t" || echo "  not ready: $t"
			done
			return 1
		fi
		sleep 2
	done
}

# A release must keep the original log and all its earlier bytes. Appends during a test are normal.
log_prefix()
(
    set -o pipefail
    stat -Lc '%d:%i' -- "$LOG" && head -c "$1" -- "$LOG" | sha256sum
)

record_release_log()
{
    [[ -s $LOG && -f $LOG ]] || return 1
    release_log_bytes=$(stat -Lc %s -- "$LOG") || return 1
    release_log_prefix=$(log_prefix "$release_log_bytes")
}

# grep exits 1 on an empty match set. A read error from either command must fail verification.
scan_matches()
{
    local -a codes
    tail -n "+$2" -- "$1" | grep -aE -- "$3"
    codes=("${PIPESTATUS[@]}")
    (( codes[0] == 0 && codes[1] <= 1 ))
}

scan_log()
{
	local from_line="${1:-1}"
	local hits prefix
	if [[ -n $release_log_prefix ]] && { ! prefix=$(log_prefix "$release_log_bytes") || [[ $prefix != "$release_log_prefix" ]]; }
	then
		echo "The release project log was replaced, truncated or became unreadable: $LOG" >&2
		return 1
	fi
	hits=$(scan_matches "$LOG" "$from_line" "$RED_PATTERN|$CRASH_PATTERN|$BOX_PATTERN") || { echo "Log scan failed: $LOG" >&2; return 1; }
	if [[ -n "$hits" ]]
	then
		[[ -z $verification_directory ]] || printf '%s\n' "$hits" >> "$verification_directory/errors.log"
		echo "LOG ERRORS detected:"
		echo "$hits" | head -20 | sed 's/^/  /'
		local count
		count=$(echo "$hits" | wc -l)
		[[ $count -gt 20 ]] && echo "  ... and $((count - 20)) more"
		return 1
	fi
	echo "log clean"
	return 0
}

## Selftest output lives in each thread attempt’s tests.log, not in project.log
## (@boilerplate/logging/ß.selftestRoute.mjs). Red lines are NEVER diverted there
## — fd 2 always stays in project.log, which is what keeps scan_log above able to
## see a failure raised inside a test. The CRASH markers are matched on TEXT and
## some of their producers are not red, so this scans the sinks for those too: a
## crash marker must not become invisible by having been produced during a test.
##
## WINDOWED like scan_log, but the window CANNOT come from the pre-run file:
## a sink belongs to ONE process and one retained attempt. A restarted thread
## gets a new path, so offsets from the previous attempt cannot be reused.
##
## So the window is decided per mode: a sink whose process this run restarted
## has NO earlier window and is scanned whole (SINKS_FRESH), and a file that
## SHRANK since it was recorded was truncated or recreated underneath us and is
## scanned whole as well — a byte-level backstop that holds even if a mode
## forgets to declare itself. Only --no-restart, where the threads keep their
## open fds and the files merely grow, uses the recorded offset.
##
## The scan reports how many lines it read: "clean" over an empty window and
## "clean" over the run's whole output are the same words otherwise, which is
## exactly how the blind window survived a green run.
declare -A sink_offset
declare -A sink_bytes
## "all" — every sink was replaced (full restart); "<thread>" — only that
## thread's; "" — nothing was restarted, the recorded offsets hold.
SINKS_FRESH=""
## Overridable ONLY by --sink-window-check below, which exercises these two
## functions against a scratch directory.
SINK_DIR="$RUN_LOG/threads"

record_sink_offsets()
{
	local f
	for f in "$SINK_DIR"/*/current/tests.log "$SINK_DIR"/*.log/tests.log
	do
		[[ -f "$f" ]] || continue
        f=$(realpath "$f")
		sink_offset["$f"]=$(($(wc -l < "$f" 2> /dev/null || echo 0) + 1))
		sink_bytes["$f"]=$(wc -c < "$f" 2> /dev/null || echo 0)
	done
}

## The first line of "$1" this run is answerable for.
sink_window()
{
	local f="$1" now
	[[ "$SINKS_FRESH" == "all" ]] && { echo 1; return; }
	[[ -n "$SINKS_FRESH" && "$f" == "$SINK_DIR/$SINKS_FRESH.log/tests.log" ]] && { echo 1; return; }
	[[ -z "${sink_offset[$f]+set}" ]] && { echo 1; return; }
	now=$(wc -c < "$f" 2> /dev/null || echo 0)
	[[ $now -lt ${sink_bytes[$f]:-0} ]] && { echo 1; return; }
	echo "${sink_offset[$f]}"
}

scan_sinks()
{
	local f from hits found=0 scanned=0
	for f in "$SINK_DIR"/*/current/tests.log "$SINK_DIR"/*.log/tests.log
	do
		[[ -f "$f" ]] || continue
        f=$(realpath "$f")
		from="$(sink_window "$f")"
		scanned=$((scanned + $(tail -n "+$from" "$f" 2> /dev/null | wc -l)))
		if ! hits=$(scan_matches "$f" "$from" "$CRASH_PATTERN")
		then
			echo "Selftest log scan failed: $f" >&2
			found=1
			continue
		fi
		if [[ -n "$hits" ]]
		then
			found=1
			[[ -z $verification_directory ]] || printf '%s\n' "CRASH MARKERS in $f:" "$hits" >> "$verification_directory/errors.log"
			echo "CRASH MARKERS in $f:"
			echo "$hits" | head -10 | sed 's/^/  /'
		fi
	done
	if [[ $found -eq 1 ]]
	then
		return 1
	fi
	echo "selftest sinks clean ($scanned lines scanned)"
	return 0
}

## --sink-window-check <dir>: exercise record_sink_offsets/sink_window/scan_sinks
## against a scratch directory, with no running application. This is the
## regression the blind window needed: each case plants a crash marker where a
## real run puts one and asserts the verdict, so a window that reads nothing
## fails HERE instead of printing "clean". Driven by
## @system-modules/selftest-cli/selftest@worker/verify-sink-window.mjs.
if [[ "$MODE" == "--sink-window-check" ]]
then
	SINK_DIR="${ARGS[1]:-}"
	[[ -d "$SINK_DIR" ]] || { echo "sink-window-check: '$SINK_DIR' is not a directory"; exit 1; }
	sink="$SINK_DIR/probe.log/tests.log"
	mkdir -p "$(dirname "$sink")"
	failed=0

	check()
	{
		local name="$1" want="$2" got="$3" out="$4"
		if [[ "$want" == "$got" ]]
		then
			echo "  ok   $name"
		else
			failed=1
			echo "  FAIL $name — expected exit $want, got $got"
			echo "$out" | sed 's/^/       /'
		fi
	}

	## 1. Full restart, and the new run is LONGER than the old file: the marker
	##    sits before the pre-restart offset, and no size comparison can see it.
	seq 1 400 > "$sink"
	record_sink_offsets
	{ echo "FATAL boot marker"; seq 1 500; } > "$sink"
	SINKS_FRESH="all"
	out="$(scan_sinks)"; check "full restart scans the fresh file whole" 1 $? "$out"

	## 2. Per-thread restart: the restarted thread's own sink is fresh.
	SINKS_FRESH="probe"
	out="$(scan_sinks)"; check "the restarted thread's own sink is scanned whole" 1 $? "$out"

	## 3. The size backstop: a file that shrank was truncated or recreated, so
	##    it has no earlier window even when no mode declared it fresh.
	{ echo "FATAL restarted underneath us"; seq 1 5; } > "$sink"
	SINKS_FRESH="other"
	out="$(scan_sinks)"; check "a shrunk sink is rescanned from line 1" 1 $? "$out"

	## 4. --no-restart: the fds stay open, the file only grows, and an OLD
	##    marker must not fail this run.
	{ echo "FATAL earlier run"; seq 1 400; } > "$sink"
	record_sink_offsets
	SINKS_FRESH=""
	echo "quiet line" >> "$sink"
	out="$(scan_sinks)"; check "no-restart ignores a marker before its window" 0 $? "$out"
	echo "FATAL this run" >> "$sink"
	out="$(scan_sinks)"; check "no-restart catches a marker inside its window" 1 $? "$out"

	## A survivor's notice about a crash stays a crash marker if a sink ever holds it.
	{ printf '\033[33mThread probe [service] has crashed (code null, signal SIGKILL) — this thread continues\033[0m\n'; seq 1 5; } > "$sink"
	SINKS_FRESH="all"
	out="$(scan_sinks)"; check "a notice-level crash line fails the sink scan" 1 $? "$out"

	verification_directory=$(mktemp -d "$SINK_DIR/verification-XXXXXXXX") || exit 1
	printf 'IPC dropped message %d\n' {1..21} > "$sink"
	out="$(scan_sinks)"; check "a long list of dropped messages fails" 1 $? "$out"
	tail -n +2 "$verification_directory/errors.log" | cmp -s - "$sink"; check "the entire list of dropped messages is saved" 0 $? "$out"
	unlink "$verification_directory/errors.log"
	rmdir "$verification_directory"
	verification_directory=

	## 5. The line count is reported, so "clean" over an empty window is
	##    distinguishable from "clean" over the run's output.
	seq 1 12 > "$sink"
	SINKS_FRESH="all"
	out="$(scan_sinks)"
	if [[ "$out" == *"(12 lines scanned)"* ]]
	then
		echo "  ok   the scan reports how many lines it read"
	else
		failed=1
		echo "  FAIL the scan does not report its line count: $out"
	fi

	rm -f "$sink"
	rmdir "$(dirname "$sink")" 2> /dev/null
	[[ $failed -eq 0 ]] && { echo "sink-window-check OK"; exit 0; }
	echo "sink-window-check FAILED"
	exit 1
fi

## --log-scan-file <file>: the real scan_log over one given file, read-only. How
## @system-modules/selftest-cli/selftest@worker/expected-errors-declared.mjs asks the
## gate about output a child really wrote, which a live log must never contain.
if [[ "$MODE" == "--log-scan-file" ]]
then
	LOG="${ARGS[1]:-}"
	[[ -f "$LOG" ]] || { echo "log-scan-file: '$LOG' is not a file"; exit 2; }
	scan_log 1
	exit $?
fi

## --log-scan-check <dir>: exercise scan_log against a scratch project.log, with no
## running application. A PASSING full verification run proves only the positive
## branch — it cannot prove that a box BEFORE the window is correctly ignored, and a
## rule that failed on the whole historical log would make every --no-restart run
## permanently red. Both branches are therefore pinned here, offline. Driven by
## @system-modules/selftest-cli/selftest@worker/verify-log-scan.mjs.
if [[ "$MODE" == "--log-scan-check" ]]
then
	scratch="${ARGS[1]:-}"
	[[ -d "$scratch" ]] || { echo "log-scan-check: '$scratch' is not a directory"; exit 1; }
	## The fixture TRUNCATES and finally DELETES the file it scans, so it must never
	## be handed a path a real log could occupy. It therefore writes into a
	## subdirectory OF ITS OWN MAKING and removes only that — `--log-scan-check var`,
	## the obvious operator typo, then plants nothing next to the live project.log
	## and destroys nothing. Same containment the sibling --sink-window-check has by
	## construction ($SINK_DIR/probe.log/tests.log).
	scratch="$scratch/log-scan-check"
	mkdir -p "$scratch" || { echo "log-scan-check: cannot create '$scratch'"; exit 1; }
	LOG="$scratch/project.log"
	failed=0

	check()
	{
		local name="$1" want="$2" got="$3" out="$4"
		if [[ "$want" == "$got" ]]
		then
			echo "  ok   $name"
		else
			failed=1
			echo "  FAIL $name — expected exit $want, got $got"
			echo "$out" | sed 's/^/       /'
		fi
	}

	box()
	{
		printf '┏━━━ %s %s\n┃ Error: planted\n┗━━━━ đ x\n' "$1" "$2"
	}

	## 1-2. THE WINDOW. The same file, scanned from line 10 and from line 1: a box
	##      at line 3 belongs to an earlier run and must not fail this one, and the
	##      identical box inside the window must.
	{ echo "line 1"; echo "line 2"; box "đeterminate" "Ⓦ worker 1:00:00 AM"; seq 4 20; } > "$LOG"
	out="$(scan_log 10)"; check "a box BEFORE the window does not fail the scan" 0 $? "$out"
	out="$(scan_log 1)"; check "a box INSIDE the window fails the scan" 1 $? "$out"

	## 3. TAGGED IS NOT EXEMPT. The test: tag proves which test was running, never
	##    that the error was expected — the header matches identically either way.
	{ box "đeterminate" "test:some/test Ⓦ worker 1:00:00 AM"; seq 1 5; } > "$LOG"
	out="$(scan_log 1)"; check "a test-tagged box fails the scan exactly like an untagged one" 1 $? "$out"

	## 4. The detonator's header is the same class of report.
	{ box "ĐETONATE" "Ⓦ worker 1:00:00 AM"; seq 1 5; } > "$LOG"
	out="$(scan_log 1)"; check "a ĐETONATE box fails the scan" 1 $? "$out"

	## 5. PROSE IS NOT A REPORT. The word appears in documentation and in log lines
	##    about the mechanism; only the anchored box header is a failure.
	{ echo "the đeterminate handler logs and continues"; echo "┃ mentions ĐETONATE mid-line"; seq 1 5; } > "$LOG"
	out="$(scan_log 1)"; check "prose naming đeterminate is not a box" 0 $? "$out"

	## 6. Regression: the pre-existing red rule still bites inside the window.
	{ printf '\033[31mred line\033[0m\n'; seq 1 5; } > "$LOG"
	out="$(scan_log 1)"; check "an SGR-31 line still fails the scan" 1 $? "$out"

	## 6b. The red rule grants the test: tag no exemption either.
	{ printf '\033[31m Ⓦ test: some/test ➤ red line\033[0m\n'; seq 1 5; } > "$LOG"
	out="$(scan_log 1)"; check "a test-tagged SGR-31 line fails the scan like an untagged one" 1 $? "$out"

	echo "rpc.reply.dropped target=worker code=ZMQ_RECEIVE_FAILED" > "$LOG"
	out="$(scan_log 1)"; check "a dropped RPC reply fails the scan" 1 $? "$out"

	## A red boot run: no " crashed " line any more, the tester's own red line fails it.
	verdict="# probe.tester [task] finished with failure (code 84)"
	{ printf '\033[31mSelftest suite FAILED: 1/9 failed\033[0m\n'; echo "$verdict"; } > "$LOG"
	out="$(scan_log 1)"; check "a red verdict fails the scan" 1 $? "$out"
	echo "$verdict" > "$LOG"
	out="$(scan_log 1)"; check "the master's verdict line alone is no crash marker" 0 $? "$out"

	## A real crash, whichever line the scan meets.
	crash="# probe [service] crashed (code null, signal SIGKILL) — remaining threads continue"
	printf '\033[31m%s\033[0m\n' "$crash" > "$LOG"
	out="$(scan_log 1)"; check "the master's red crash line fails the scan" 1 $? "$out"
	echo "$crash" > "$LOG"
	out="$(scan_log 1)"; check "CRASH_PATTERN alone catches the crash line" 1 $? "$out"
	printf '\033[33mThread probe [service] has crashed (code null, signal SIGKILL) — this thread continues\033[0m\n' > "$LOG"
	out="$(scan_log 1)"; check "a survivor's notice fails the scan" 1 $? "$out"

	## The verdict in the report, the other half of failing a red boot run.
	RUN_LOG="$scratch/run"
	STARTER="probe"
	report="$RUN_LOG/threads/$STARTER.tester/current/selftest.report"
	out="$(check_boot_selftest_report 0)"; check "a missing boot report fails" 1 $? "$out"
	mkdir -p "$(dirname "$report")"
	printf '{\n    "total": 9,\n    "failed": 2\n}' > "$report"
	out="$(check_boot_selftest_report 0)"; check "a report with failures fails" 1 $? "$out"
	printf '{\n    "total": 9,\n    "failed": 0\n}' > "$report"
	out="$(check_boot_selftest_report 0)"; check "a report without failures passes" 0 $? "$out"

	## A partial report never substitutes for the full boot verdict, or vice versa.
	task_report="$(dirname "$report")/selftest.tester.report"
	out="$(check_tester_report 2>&1)"; check "the boot report alone cannot cover the release tester task" 1 $? "$out"
	cat > "$task_report" <<'REPORT'
{"total":3,"failed":0,"interrupted":null,"skipped":1,"suites":[{"thread":"tester"}],"results":[
{"test":"probe/first","pass":true,"thread":"tester"},{"test":"probe/second","pass":true,"thread":"tester"},
{"test":"probe/optional","skipped":true,"thread":"tester"}],"undeclaredRedLines":[]}
REPORT
	out="$(check_tester_report 2>&1)"; check "the release tester task passed" 0 $? "$out"
	for change in 's/"failed":0/"failed":1/' 's/"interrupted":null/"interrupted":{}/' 's/"pass":true/"pass":false/' 's/"tester"/"worker"/g' \
		's/"total":3/"total":2/' 's/\[\]/["red"]/' 's/"pass":true,//' 's/"skipped":1/"skipped":0/' 's/"test":"[^"]*",//' 's/"skipped":true/"pass":false,"skipped":true/'
	do
		sed -i.bak "$change" "$task_report"
		out="$(check_tester_report 2>&1)"; check "the tester task rejects $change" 1 $? "$out"
		mv "$task_report.bak" "$task_report"
	done

	## The boot run switched off by configuration: a fresh selftest.off is exit 2, not red.
	marker="$RUN_LOG/threads/$STARTER.tester/current/selftest.off"
	printf '{\n    "boot": false\n}' > "$marker"
	out="$(check_boot_selftest_report 0)"; check "a fresh report wins over an off marker" 0 $? "$out"
	rm -f "$report"
	since=$(stat -c %Y "$marker")
	out="$(check_boot_selftest_report "$since")"; check "a fresh off marker is exit 2" 2 $? "$out"
	if [[ $out == *"OFF BY CONFIGURATION"* ]]; then status=0; else status=1; fi
	check "an off marker says the run is off by configuration" 0 "$status" "$out"
	out="$(check_boot_selftest_report $((since + 1)))"; check "a stale off marker is a missing report" 1 $? "$out"
	rm -rf "$RUN_LOG"

	## Keep every hit from both windows even when only the first 20 are shown.
	verification_directory=$(mktemp -d "$scratch/verification-XXXXXXXX") || exit 1
	printf '\033[31m Ⓦ test: sample/fault ➤ error %d\033[0m\n' {1..31} > "$LOG"
	out="$(scan_log 1)"; check "the first window fails" 1 $? "$out"
	if [[ $out == *"11 more"* && $out != *"error 31"* ]]; then status=0; else status=1; fi
	check "the console is bounded" 0 "$status" "$out"
	echo "rpc.reply.dropped target=worker" >> "$LOG"
	out="$(scan_log 32)"; check "the second window fails" 1 $? "$out"
	cmp -s "$LOG" "$verification_directory/errors.log"; check "both windows are saved in full" 0 $? "$out"
	unlink "$verification_directory/errors.log"
	rmdir "$verification_directory"
	verification_directory=

	## 7. A clean window is clean.
	seq 1 20 > "$LOG"
	out="$(scan_log 1)"
	check "a clean window passes" 0 $? "$out"
	if [[ "$out" == *"log clean"* ]]
	then
		echo "  ok   a clean scan says so"
	else
		failed=1
		echo "  FAIL a clean scan does not report 'log clean': $out"
	fi

	record_release_log || exit 1
	echo "more output" >> "$LOG"
	out="$(scan_log 21)"; check "an append preserves the log" 0 $? "$out"
	mv "$LOG" "$LOG.old"
	out="$(scan_log 21 2>&1)"; check "a missing log fails" 1 $? "$out"
	cp "$LOG.old" "$LOG"
	out="$(scan_log 21 2>&1)"; check "a replaced log fails" 1 $? "$out"
	mv "$LOG.old" "$LOG"
	printf 'changed\n' > "$LOG"
	out="$(scan_log 21 2>&1)"; check "a truncated log fails" 1 $? "$out"
	seq 51 90 > "$LOG"
	out="$(scan_log 21 2>&1)"; check "a rewritten prefix in a longer log fails" 1 $? "$out"
	rm -f "$LOG"
	rmdir "$scratch" 2> /dev/null
	[[ $failed -eq 0 ]] && { echo "log-scan-check OK"; exit 0; }
	echo "log-scan-check FAILED"
	exit 1
fi

bp_begin_tests || exit 1

## Module-name uniqueness, BEFORE anything that needs a running or installed
## application. A second collection offering a module name already taken makes
## the boot exit 72, so a colliding tree cannot restart, cannot populate
## runtime/processes/cli, and would otherwise be reported as "RESTART FAILED" with a log tail
## naming neither path nor rule. This runs in every operational mode and costs
## ~50ms. Its placement above the runtime/processes/cli guard below is the property that makes
## it reachable on a never-booted tree — pinned by
## @system-modules/tester@dev/selftest@worker/module-name-check.mjs.
module_names_out="$(node @boilerplate/tooling/check-module-names.mjs 2>&1)"
module_names_status=$?
if [[ $module_names_status -ne 0 ]]
then
	echo "$module_names_out"
	## An unreadable tree and a collision are different verdicts and must not
	## read the same: exit 2 means the inventory could not be taken at all.
	if [[ $module_names_status -eq 2 ]]
	then
		echo "VERIFY FAILED (module inventory)"
	else
		echo "VERIFY FAILED (module names)"
	fi
	exit 1
fi

STARTER="$(starter)"
if [[ -z "$STARTER" && -n "$MODE" ]]
then
	echo "No thread CLI executables in runtime/processes/cli — is the application installed?"
	exit 1
fi

log_offset=1
## A full restart in development mode rebuilds every changed frontend before
## the server threads can report READY (112 s of builder time on devstage after
## a code deployment), so 150 s failed healthy boots. wait_for_boot polls, so
## the budget only bounds a genuinely stuck boot; a fast boot still returns early.
boot_timeout=600
## The instant this run began — everything the boot pass reports has to be
## younger than this, or it belongs to some earlier run.
run_started=$(date +%s)

## Where each selftest sink stood before this run. It confines scan_sinks to
## this run's lines for the threads that KEEP their process; the ones this run
## restarts get a fresh file instead and are declared below (SINKS_FRESH).
record_sink_offsets

case "$MODE" in

	"")
		echo "## verify: full restart"
		## Every thread is replaced, so every sink is this run's own file.
		SINKS_FRESH="all"
		previous_run="$RUN_LOG"
		restart_out="$(bash restart.sh 2>&1)"
		restart_code=$?
		# Fail loudly if restart.sh errored or did not run to completion
		# (the service-control acknowledgement is result=ok verb=restart). A failed
		# restart could leave the OLD system running and the readiness wait
		# below would pass against stale code.
		if ! bp_restart_acknowledged "$restart_code" "$restart_out"
		then
			echo "RESTART FAILED (exit $restart_code):"
			tail -n 15 <<< "$restart_out"
			echo "VERIFY FAILED (restart)"
			exit 1
		fi
        for _ in $(seq 1 60)
        do
            RUN_LOG=$(node "$BP_RUNTIME_HELPER" current "$PWD") || exit 1
            bp_fresh_run "$previous_run" "$RUN_LOG" && break
            sleep 1
        done
        bp_fresh_run "$previous_run" "$RUN_LOG" || { echo "VERIFY FAILED: restart did not create a fresh run"; exit 1; }
        LOG="$RUN_LOG/project.log"
        SINK_DIR="$RUN_LOG/threads"
        for _ in $(seq 1 60)
        do
            STARTER="$(starter)"
            [[ -n "$STARTER" && -s runtime/processes/threads.list ]] && break
            ## An essential thread can fail before any thread created its CLI.
            [[ -n "$(gave_up_threads)" ]] && break
            sleep 1
        done
        if [[ -n "$(gave_up_threads)" ]]
        then
            echo "GAVE UP — the starter gave up on required thread(s):"
            gave_up_threads
            echo "VERIFY FAILED (boot)"
            exit 1
        fi
        [[ -n "$STARTER" ]] || { echo "VERIFY FAILED: no thread CLI registered after restart"; tail -n 30 "$LOG"; exit 1; }
        ;;

	--no-restart)
		echo "## verify: running system (no restart)"
		## Scan only lines produced during THIS verify run. Scanning the whole
		## historical log made --no-restart permanently red after any noisy
		## (but recovered) boot earlier in the log's lifetime.
		if [[ $FROM_BOOT == 1 ]]
		then
			# The private release instance started solely for this check. Its entire log belongs to us.
			log_offset=1
			SINKS_FRESH=all
		else
			log_offset=$(($(wc -l < "$LOG" 2> /dev/null || echo 0) + 1))
		fi
		boot_timeout=30
		;;

	*)
		if ! grep -q "^$MODE	" runtime/processes/threads.list 2> /dev/null
		then
			echo "Unknown thread '$MODE'. Threads:"
			awk -F'\t' '{ print "  " $1 " (" $2 ")" }' runtime/processes/threads.list 2> /dev/null
			exit 1
		fi
		echo "## verify: per-thread restart of '$MODE'"
		log_offset=$(($(wc -l < "$LOG" 2> /dev/null || echo 0) + 1))
		## Only this thread's process is replaced; every other sink keeps its
		## open fd and its recorded offset.
		SINKS_FRESH="$MODE"
		if thread_responds "$MODE"
		then
			"runtime/processes/cli/$STARTER.$MODE" restart > /dev/null
		else
			helper=""
			for t in $(required_threads)
			do
				if [[ "$t" != "$MODE" ]] && thread_responds "$t"
				then
					helper="$t"
					break
				fi
			done
			if [[ -z "$helper" ]]
			then
				echo "No responsive thread to relay the restart — is the application running?"
				exit 1
			fi
			"runtime/processes/cli/$STARTER.$helper" restart "$MODE" > /dev/null
		fi
		boot_timeout=60
		sleep 2
		;;

esac

[[ -n "$RUN_LOG" && -f "$LOG" ]] || { echo "No current startup log" >&2; exit 1; }
if [[ $FROM_BOOT == 1 ]]; then record_release_log || { echo "No readable release log" >&2; exit 1; }; fi
verification_directory=$(mktemp -d "$RUN_LOG/verification-XXXXXXXX") || exit 1
exec > >(tee "$verification_directory/verify.log") 2>&1

echo "## waiting for threads"
wait_for_boot "$boot_timeout" || { echo "VERIFY FAILED (boot)"; exit 1; }
echo "threads ready"

## …and for the boot selftest run, so this script's suites do not run on top of
## it. A no-op in --no-restart mode and on a per-thread restart: the task threads
## are long gone by then.
echo "## waiting for the boot selftest run"
boot_selftests_ok=0
boot_off=0
## Worker lifecycle fixtures have a 15-minute suite budget; allow the remaining
## serialized suites time too, without changing ordinary RPC deadlines.
wait_for_boot_selftests 1800 || { echo "VERIFY FAILED (boot selftests still active; no live suites started)"; exit 1; }
## …and only a FULL restart has a boot run of its own to check: in --no-restart
## and per-thread mode the task threads are long gone and the report on disk
## belongs to whatever boot brought this system up.
if [[ -z "$MODE" && $boot_selftests_ok -eq 0 ]]
then
	check_boot_selftest_report "$run_started"
	case $? in
		0) ;;
		2) boot_off=1 ;;
		*) boot_selftests_ok=1 ;;
	esac
elif [[ $FROM_BOOT == 1 ]]
then
	check_tester_report || boot_selftests_ok=1
else
	echo "boot selftest run: not part of this mode"
fi

## The pre-test scan covers the boot window; a second scan after the tests
## covers the test window — red output produced DURING the selftests used to
## be invisible to the same run and then poisoned later --no-restart checks.
## The offset is taken before the boot scan so no line falls between windows.
pretest_offset=$(($(wc -l < "$LOG" 2> /dev/null || echo 0) + 1))

echo "## scanning log (boot window)"
scan_log "$log_offset"
log_ok=$?
if [[ $FROM_BOOT == 1 && $log_ok == 0 ]]; then record_release_log || { echo "Cannot record boot log" >&2; exit 1; }; fi

tests_state="ok"
if [[ -z "$MODE" && $LIVE -eq 0 && $boot_off -eq 0 ]]
then
	## The boot run above is this full restart's test run: it covers every
	## thread's suite and its report was just required to be fresh and green.
	echo "## live suites: covered by the boot selftest run (add --live to run them again)"
	tests_ok=0
	tests_state="boot run"
else
	attempts_before=$(non_manual_attempts)
	if [[ $boot_off -eq 1 ]]
	then
		echo "## running tests (in place of the boot selftest run, off by configuration)"
	else
		echo "## running tests"
	fi
	BP_VERIFY=1 bash @boilerplate/tooling/tests.sh
	tests_ok=$?
	[[ $tests_ok -eq 0 ]] || tests_state="failed"

	attempts_after=$(non_manual_attempts)
	if [[ "$attempts_before" != "$attempts_after" ]]
	then
		echo "VERIFY FAILED: thread attempts changed during the test suite"
		exit 1
	fi
fi

echo "## scanning log (test window)"
scan_log "$pretest_offset"
testlog_ok=$?

if [[ $(node "$BP_RUNTIME_HELPER" current "$PWD") != "$RUN_LOG" ]]
then
    echo "VERIFY FAILED: application run changed during verification"
    exit 1
fi

echo "## scanning selftest sinks"
scan_sinks
sinks_ok=$?

echo ""
if [[ $log_ok -eq 0 && $tests_ok -eq 0 && $testlog_ok -eq 0 && $boot_selftests_ok -eq 0 && $sinks_ok -eq 0 ]]
then
	bp_record_tests "$RUN_LOG/threads/$STARTER.builder/current" || exit 1
	if [[ $boot_off -eq 1 ]]
	then
		echo "VERIFY OK (boot selftest run off by configuration; the tester thread's own tests did not run)"
	else
		echo "VERIFY OK"
	fi
	exit 0
fi
boot_state=ok
[[ $boot_selftests_ok -eq 0 ]] || boot_state=failed
[[ $boot_off -eq 0 ]] || boot_state="off by configuration"
echo "VERIFY FAILED (boot log: $([[ $log_ok -eq 0 ]] && echo ok || echo errors), boot selftests: $boot_state, tests: $tests_state, test log: $([[ $testlog_ok -eq 0 ]] && echo ok || echo errors), selftest sinks: $([[ $sinks_ok -eq 0 ]] && echo ok || echo markers))"
exit 1
