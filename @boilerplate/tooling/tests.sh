#!/bin/bash
# CODEPAD icon: mdi-check-all
## Framework selftest driver — asks each live thread to run its registered selftests
## sequentially via the `selftest` CLI command. Tests live in module
## selftest/ directories (contract: @boilerplate-loaders/selftest/module.md).
## Usage: bash @boilerplate/tooling/tests.sh [filter | --full | --affected [--plan] [--explain] [--json] [--baseline FILE] ... | --inspect inventory|snapshot|resources|diff]
## The options and exit codes of --affected: @boilerplate/documentation/incremental-selftests.md

cd "$(dirname "${BASH_SOURCE[0]}")/../.." || exit 1

## Route incremental / plan / explain modes to the shared planner/dispatcher (never issues a full release proof).
use_incremental=0
for arg in "$@"
do
    case "$arg" in
        --affected|--inspect|--plan|--explain|--json|--baseline|--candidate|--resources|--baseline-resources|--formats|--extra|--state|--skip-heavy|--registry|--starter|--receipt)
            use_incremental=1
            break
            ;;
    esac
done
if [[ $use_incremental -eq 1 ]]
then
    ## With the flag the command needs no second process for its parser, so a signal reaches the process that runs the tests.
    exec node --expose-internals @boilerplate/tooling/selftest-exec.mjs "$@"
fi

## An unfiltered sweep invalidates previous release evidence. Only verify.sh may issue new evidence.
if [[ ${1:-} = "--full" ]]
then
    shift
fi

FILTER="${1:-}"
source @boilerplate/tooling/verify-restart.sh || exit 1
if [[ -z $FILTER && -z ${BP_VERIFY:-} ]]
then
    bp_begin_tests || exit 1
fi

STARTER=""
for exe in runtime/processes/cli/*
do
	name="$(basename "$exe")"
	case "$name" in
		ipc-*) continue ;;
	esac
	STARTER="${name%%.*}"
	break
done

if [[ -z "$STARTER" ]]
then
	echo "No thread CLI executables in runtime/processes/cli — is the application running?"
	exit 1
fi

total=0
failed_threads=0
threads_run=0
started=$SECONDS

# The release proof needs every service in one run. Manual HMR threads can start and stop inside a selftest.
declare -A required=() tested=()
threads=runtime/log/current/threads
progress=
if [[ -z $FILTER && -s runtime/releases/current-receipt.json && -s $threads/$STARTER.builder/current/frontend.json ]]
then
    BP_TEST_RECEIPT=${BP_TEST_RECEIPT:-$(sha256sum runtime/releases/current-receipt.json)} || exit 1
    while IFS=$'\t' read -r thread lifecycle _
    do
        [[ $lifecycle != task && $lifecycle != manual ]] || continue
        required[$thread]=$(realpath -e "$threads/$STARTER.$thread/current") || exit 1
    done < runtime/processes/threads.list
    ((${#required[@]})) || { echo "No required threads in the registry" >&2; exit 1; }
    mkdir -p runtime/temporary || exit 1
    progress=$(mktemp "$PWD/runtime/temporary/test-sweep-XXXXXXXX") || exit 1
    trap 'rm -f -- "$progress" "$progress.result"' EXIT
fi

run_thread_tests()
{
    if [[ -n $progress ]]
    then
        bp_guarded_tests "$1" "$progress" "$threads/$STARTER" required
    else
        # shellcheck disable=SC2086 # Keep the existing space-separated filters.
        "$1" selftest $FILTER --benchmarks 2>&1
    fi
}

for socket in runtime/processes/cli/ipc-*.socket
do
	[[ -S "$socket" ]] || continue
	thread="$(basename "$socket")"
	thread="${thread#ipc-}"
	thread="${thread%.socket}"

	## Readiness gate, not just liveness: a dependency-waved task thread
	## (e.g. doctag after builder) can be mid-boot long after the services
	## are up — testing it before ß.READY is meaningless.
	"runtime/processes/cli/$STARTER.$thread" eval 'ß.READY' 2> /dev/null | grep -q true || { echo "SKIP $thread (not ready)"; continue; }

	## --benchmarks: this sweep (verify.sh --live, --no-restart) is where measurement tests run; the
	## boot run skips them. A `once` test runs only on its representative thread, here as at boot.
	thread_started=$SECONDS
	if [[ -n $progress ]]
	then
		bp_sweep_current "$threads/$STARTER" required || exit 1
	fi
	echo "Running selftests on $thread"
	if output="$(run_thread_tests "runtime/processes/cli/$STARTER.$thread")"
	then
		echo "$output" | grep -vE "^\.\.\.|DONE"
		grep -q '^PASS ' <<< "$output" && tested[$thread]=1
	else
		echo "$output" | grep -vE "FAILED$"
		failed_threads=$((failed_threads + 1))
	fi
	echo "Elapsed on $thread $((SECONDS - thread_started)) s, total $((SECONDS - started)) s"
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
[[ $failed_threads -eq 0 ]] || exit 1
for thread in "${!required[@]}"
do
    [[ ${tested[$thread]:-} && $(realpath -e "$threads/$STARTER.$thread/current") = "${required[$thread]}" ]] || { echo "Untested or restarted service: $thread" >&2; exit 1; }
done
# Standalone sweeps check the receipt through the last test but cannot attest to log cleanliness.
# Only verify.sh can issue release evidence, after its log, sink and service checks have all passed.
if ((${#required[@]})); then bp_sweep_current "$threads/$STARTER" required || exit 1; fi
