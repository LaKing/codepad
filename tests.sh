#!/bin/bash
# CODEPAD icon: mdi-check-all
# CODEPAD cmd: tests.sh — run every module selftest on every live thread
## Selftest driver — asks each live thread to run its registered selftests
## sequentially via the `selftest` CLI command. Tests live in module
## selftest/ directories (contract: @boilerplate-loaders/selftest/module.md).
## Usage: bash tests.sh [filter]

cd "$(dirname "${BASH_SOURCE[0]}")"

## Thread CLIs and IPC sockets live under runtime/processes and are resolved
## by the framework; the pre-adoption var/cli copies survive the migration and
## would answer nothing.
source @boilerplate/runtime.sh || exit 1
bp_runtime_paths "$PWD" || exit 1
CLI="$RUNTIME_PROCESSES/cli"

FILTER="${1:-}"

STARTER=""
for exe in "$CLI"/*
do
	## An unmatched glob expands to the pattern itself; skip it rather than
	## deriving the starter name "*" from it.
	[[ -e "$exe" ]] || continue
	name="$(basename "$exe")"
	case "$name" in
		ipc-*) continue ;;
	esac
	STARTER="${name%%.*}"
	break
done

if [[ -z "$STARTER" ]]
then
	echo "No thread CLI executables in $CLI — is the application running?"
	exit 1
fi

total=0
failed_threads=0
threads_run=0

for socket in "$CLI"/ipc-*.socket
do
	[[ -S "$socket" ]] || continue
	thread="$(basename "$socket")"
	thread="${thread#ipc-}"
	thread="${thread%.socket}"

	## Readiness gate, not just liveness: a dependency-waved task thread
	## (e.g. doctag after builder) can be mid-boot long after the services
	## are up — testing it before ß.READY is meaningless.
	"$CLI/$STARTER.$thread" eval 'ß.READY' 2> /dev/null | grep -q true || { echo "SKIP $thread (not ready)"; continue; }

	if output="$("$CLI/$STARTER.$thread" selftest $FILTER 2>&1)"
	then
		echo "$output" | grep -vE "^\.\.\.|DONE"
	else
		echo "$output" | grep -vE "FAILED$"
		failed_threads=$((failed_threads + 1))
	fi
	threads_run=$((threads_run + 1))
	count=$(echo "$output" | grep -cE "^(PASS|FAIL|SKIP) ")
	total=$((total + count))
done

echo ""
if [[ $threads_run -eq 0 ]]
then
	echo "No responsive threads — is the application running?"
	exit 1
fi
echo "selftests: $total tests on $threads_run threads, $failed_threads thread(s) with failures"
[[ $failed_threads -eq 0 ]]
