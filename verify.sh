#!/bin/bash
# CODEPAD icon: mdi-shield-check
# CODEPAD cmd: verify.sh — restart, scan the log, run the tests, one verdict
## One-shot operational verification: restart, wait for boot, scan the log
## for errors, run the smoke tests, and give a single verdict.
##
## Usage:
##   bash verify.sh                 # full restart.sh + verify everything
##   bash verify.sh <thread>        # per-thread restart + verify
##   bash verify.sh --no-restart    # verify the currently running system

cd "$(dirname "${BASH_SOURCE[0]}")"

## Runtime scaffolding (thread CLIs, IPC sockets, threads.list, the run log)
## lives under runtime/ and is resolved by the framework, never hardcoded —
## the legacy var/cli + var/project.log layout was adopted into runtime/ by
## @boilerplate/tooling/migrate-runtime.sh and the stale var/ copies survive
## the move, so a hardcoded path silently probes a dead socket.
source @boilerplate/runtime.sh || exit 1
bp_runtime_paths "$PWD" || exit 1
CLI="$RUNTIME_PROCESSES/cli"
THREADS="$RUNTIME_PROCESSES/threads.list"

MODE="${1:-}"
ESC=$(printf '\033')
RED_PATTERN="${ESC}\[(31|91)m"
## "IPC dropped": an undeclared send to a not-running thread is a real defect
## (best-effort sends declare delivery: "if-running" and are silent) — a
## normal boot must produce none.
## "rpc fanout: ... rejected": aggregate fanout excludes completed task
## threads by design, so any remaining rejection is a genuinely unreachable
## SERVICE — operationally relevant, and a verify failure.
CRASH_PATTERN="FATAL|SyntaxError| crashed |did not exit gracefully|giving up|IPC dropped|rpc fanout: target .* rejected"

starter()
{
	local exe name
	for exe in "$CLI"/*
	do
		## An unmatched glob expands to the pattern itself, which would yield
		## the starter name "*" and make every probe below fail silently for
		## the whole boot wait — the CLI directory IS empty for a moment on
		## every restart, since starter.sh clears and repopulates it.
		[[ -e "$exe" ]] || continue
		name="$(basename "$exe")"
		case "$name" in
			ipc-*) continue ;;
		esac
		echo "${name%%.*}"
		return 0
	done
	return 1
}

## Threads whose lifecycle is not "task" must come up and stay up
required_threads()
{
	awk -F'\t' '$2 != "task" { print $1 }' "$THREADS" 2> /dev/null
}

thread_ready()
{
	"$CLI/$STARTER.$1" eval 'ß.READY' 2> /dev/null | grep -q true
}

thread_responds()
{
	"$CLI/$STARTER.$1" eval 'ß.THREAD' > /dev/null 2>&1
}

## Wait until every required thread is READY and every ping-responsive
## thread (including booting task threads) is READY or gone.
wait_for_boot()
{
	local deadline=$(($(date +%s) + ${1:-150}))
	local t ok
	while true
	do
		ok=1
		for t in $(required_threads)
		do
			thread_ready "$t" || ok=0
		done
		if [[ $ok -eq 1 ]]
		then
			for t in $(awk -F'\t' '{ print $1 }' "$THREADS" 2> /dev/null)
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

scan_log()
{
	local from_line="${1:-1}"
	local hits
	hits=$(tail -n "+$from_line" "$LOG" 2> /dev/null | grep -aE "$RED_PATTERN|$CRASH_PATTERN")
	if [[ -n "$hits" ]]
	then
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

## Resolved only once the run it belongs to exists: starter.sh clears and
## repopulates the CLI directory on every boot, and restart.sh returns as soon
## as the launcher is started — so after a restart the executables appear a
## moment LATER and must be waited for, not merely looked up once.
require_starter()
{
	local deadline=$(($(date +%s) + ${1:-60}))
	while true
	do
		STARTER="$(starter)"
		[[ -n "$STARTER" ]] && return 0
		if [[ $(date +%s) -ge $deadline ]]
		then
			echo "No thread CLI executables in $CLI — is the application running?"
			exit 1
		fi
		sleep 1
	done
}

log_offset=1
boot_timeout=150

case "$MODE" in

	"")
		echo "## verify: full restart"
		restart_out="$(bash restart.sh 2>&1)"
		restart_code=$?
		# Fail loudly if restart.sh errored or did not run to completion
		# (its last line is "<script> <version> READY"). Otherwise a failed
		# restart could leave the OLD system running and the readiness wait
		# below would pass against stale code.
		if [[ $restart_code -ne 0 ]] || ! grep -q "READY" <<< "$restart_out"
		then
			echo "RESTART FAILED (exit $restart_code):"
			tail -n 15 <<< "$restart_out"
			echo "VERIFY FAILED (restart)"
			exit 1
		fi
		## The restart opened a NEW run log; everything below reads that one.
		bp_runtime_current || exit 1
		require_starter
		sleep 3
		;;

	--no-restart)
		echo "## verify: running system (no restart)"
		bp_runtime_current || exit 1
		require_starter
		## Scan only lines produced during THIS verify run. Scanning the whole
		## historical log made --no-restart permanently red after any noisy
		## (but recovered) boot earlier in the log's lifetime.
		log_offset=$(($(wc -l < "$LOG" 2> /dev/null || echo 0) + 1))
		boot_timeout=30
		;;

	*)
		bp_runtime_current || exit 1
		require_starter
		if ! grep -q "^$MODE	" "$THREADS" 2> /dev/null
		then
			echo "Unknown thread '$MODE'. Threads:"
			awk -F'\t' '{ print "  " $1 " (" $2 ")" }' "$THREADS" 2> /dev/null
			exit 1
		fi
		echo "## verify: per-thread restart of '$MODE'"
		log_offset=$(($(wc -l < "$LOG" 2> /dev/null || echo 0) + 1))
		if thread_responds "$MODE"
		then
			"$CLI/$STARTER.$MODE" restart > /dev/null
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
			"$CLI/$STARTER.$helper" restart "$MODE" > /dev/null
		fi
		boot_timeout=60
		sleep 2
		;;

esac

echo "## waiting for threads"
wait_for_boot "$boot_timeout" || { echo "VERIFY FAILED (boot)"; exit 1; }
echo "threads ready"

## The pre-test scan covers the boot window; a second scan after the tests
## covers the test window — red output produced DURING the selftests used to
## be invisible to the same run and then poisoned later --no-restart checks.
## The offset is taken before the boot scan so no line falls between windows.
pretest_offset=$(($(wc -l < "$LOG" 2> /dev/null || echo 0) + 1))

echo "## scanning log (boot window)"
scan_log "$log_offset"
log_ok=$?

echo "## running tests"
bash tests.sh
tests_ok=$?

echo "## scanning log (test window)"
scan_log "$pretest_offset"
testlog_ok=$?

echo ""
if [[ $log_ok -eq 0 && $tests_ok -eq 0 && $testlog_ok -eq 0 ]]
then
	echo "VERIFY OK"
	exit 0
fi
echo "VERIFY FAILED (boot log: $([[ $log_ok -eq 0 ]] && echo ok || echo errors), tests: $([[ $tests_ok -eq 0 ]] && echo ok || echo failed), test log: $([[ $testlog_ok -eq 0 ]] && echo ok || echo errors))"
exit 1
