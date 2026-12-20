#!/bin/bash
# CODEPAD icon: mdi-delete-sweep-outline
# CODEPAD popup: false
## Rebuild generated runtime output without deleting certificates, logs or reports.
## Legacy var/ remains untouched: it may contain unclassified or recovery data.
## Usage: bash @boilerplate/tooling/wipe-var.sh [--restart|--verify]

## Resolved BEFORE the climb, and PHYSICALLY: the shared guard is loaded from
## where this script actually sits, never from the directory the climb lands
## on — a candidate root must not get to supply its own guard. `|| exit 1` on
## the source, so a displaced lone copy with no helper beside it fails closed
## rather than running on to the delete.
SCRIPT_DIRECTORY=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
# shellcheck disable=SC1091
source "$SCRIPT_DIRECTORY/../project-root.sh" || exit 1

cd "$(dirname "${BASH_SOURCE[0]}")/../.." || exit 1

## Validate the instance root before removing named frontend output.
## The logical climb follows this script’s instance location; runtime paths
## are then canonicalized by the shared helper.
if ! require_project_root "$(pwd)"
then
	echo "refusing to wipe: $(pwd) is not a project root" >&2
	project_root_missing_report
	exit 1
fi
source "$SCRIPT_DIRECTORY/../runtime.sh" || exit 1
bp_runtime_paths "$PWD" || exit 1

## The boot selftest run's own verdict. The tester writes its attempt-local selftest.report as
## the last thing it does, so a report younger than this run's restart is proof
## the run both happened and finished — and its `failed` count is the verdict for
## the tests that live ONLY in that pass. Format mirrors verify.sh's
## check_boot_selftest_report; keep the two in step. A fresh selftest.off beside the
## report is the boot run switched off by configuration (config/selftest-runner.json
## "boot": false): said and accepted, since verify.sh --no-restart below runs the live suites.
cold_boot_selftest_report()
{
	local since="$1"
	local report marker
    local starter_name
    starter_name=$(basename "$(find "$RUNTIME_PROCESSES/cli" -type l -print -quit)")
    starter_name=${starter_name%%.*}
    report="$RUNTIME_LOG/current/threads/$starter_name.tester/current/selftest.report"
    marker="$RUNTIME_LOG/current/threads/$starter_name.tester/current/selftest.off"
	local deadline=$(($(date +%s) + 900))
	local written total failed

	while true
	do
		if [[ -f "$report" ]]
		then
			written=$(stat -c %Y "$report" 2> /dev/null || echo 0)
			[[ "$written" -ge "$since" ]] && break
		fi
		if [[ -f "$marker" && $(stat -c %Y "$marker" 2> /dev/null || echo 0) -ge "$since" ]]
		then
			echo "boot selftest run: off by configuration (config/selftest-runner.json \"boot\": false); verify.sh --no-restart below runs the live suites"
			return 0
		fi
		if [[ $(date +%s) -ge $deadline ]]
		then
			echo "NO BOOT SELFTEST REPORT ($report missing or older than this boot) — the boot selftest run did not happen"
			return 1
		fi
		sleep 5
	done

	total=$(grep -m1 '"total"' "$report" | tr -dc '0-9')
	failed=$(grep -m1 '"failed"' "$report" | tr -dc '0-9')
	if [[ -z "$total" || -z "$failed" ]]
	then
		echo "UNREADABLE BOOT SELFTEST REPORT ($report has no total/failed) — the cold boot's verdict cannot be established"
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

## The selected run file belongs to this full startup. Patterns
## copied from verify.sh (:16-23) rather than shared, for the reason ready.sh
## states: verify.sh is the gate everything else depends on.
cold_boot_scan_log()
{
	local esc red crash box hits count

	esc=$(printf '\033')
	red="${esc}\[(31|91)m"
	crash="FATAL|SyntaxError| crashed |did not exit gracefully|giving up|IPC dropped|rpc fanout: target .* rejected"
	## A boxed đ/Đ report is a failure diagnostic with no colour of its own — see
	## verify.sh's BOX_PATTERN for why it is unconditional and why the test: tag
	## never exempts one.
	box="^┏━━━ (đeterminate|ĐETONATE) "

	hits=$(grep -aE "$red|$crash|$box" $RUNTIME_LOG/current/project.log 2> /dev/null)
	if [[ -n "$hits" ]]
	then
		echo "LOG ERRORS in the cold boot:"
		echo "$hits" | head -20 | sed 's/^/  /'
		count=$(echo "$hits" | wc -l)
		[[ $count -gt 20 ]] && echo "  ... and $((count - 20)) more"
		return 1
	fi
	echo "cold boot log clean ($(wc -l < $RUNTIME_LOG/current/project.log) lines scanned)"
	return 0
}

cold_start_verify()
{
	local started rc=0 restart_code

	started=$(date +%s)

	echo "## cold start: restarting with empty frontend output"
	bash restart.sh
	restart_code=$?
	if [[ $restart_code -ne 0 ]]
	then
		echo "COLD START FAILED (restart.sh exit $restart_code)"
		return 1
	fi

	echo "## cold start: waiting for readiness"
	bash @boilerplate/tooling/ready.sh --wait 900 || rc=1

	echo "## cold start: the boot selftest run"
	cold_boot_selftest_report "$started" || rc=1

	echo "## cold start: scanning the cold boot's log"
	cold_boot_scan_log || rc=1

	echo "## cold start: the live suite"
	bash @boilerplate/tooling/verify.sh --no-restart || rc=1

	echo ""
	if [[ $rc -eq 0 ]]
	then
		echo "COLD START OK"
		return 0
	fi
	echo "COLD START FAILED"
	return 1
}

## Validated BEFORE the delete: a typo must not cost the frontend output and then
## report a usage error.
case "${1:-}" in
	""|--restart|--verify) ;;
	*)
		echo "unknown option '$1' — usage: bash @boilerplate/tooling/wipe-var.sh [--restart|--verify]" >&2
		exit 1
		;;
esac

mkdir -p "$RUNTIME_PROCESSES" || exit 1
exec 8> "$RUNTIME_PROCESSES/application.lock"
flock -n 8 || { echo "Stop the application before rebuilding runtime output" >&2; exit 1; }
for output in "$RUNTIME_INDEX" "$RUNTIME_VUE"
do
    [[ ! -L "$output" ]] || { echo "Refusing to remove symlinked output: $output" >&2; exit 1; }
    rm -rf -- "$output"
done
flock -u 8

echo "Generated frontend output removed; certificates, logs, reports, temporary and legacy data preserved"

case "${1:-}" in

	--restart)
		bash restart.sh
		;;

	--verify)
		cold_start_verify
		exit $?
		;;

	*)
		echo "run ./restart.sh to rebuild"
		;;

esac
