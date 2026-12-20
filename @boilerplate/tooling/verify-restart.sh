#!/bin/bash
# Restart checks and release test evidence for verify.sh and tests.sh.
bp_restart_acknowledged()
{
    [[ $1 -eq 0 ]] && grep -qE '^result=ok verb=restart unit=[A-Za-z0-9_.@:-]+( |$)' <<< "$2"
}

bp_fresh_run()
{
    [[ -n $2 && $2 != "$1" ]]
}

# A failed SIGTERM result can still be fully stopped; no process/job may remain.
bp_service_quiescent()
{
    [[ ( $1 = inactive || $1 = failed ) && $2 = 0 && -z $3 && -z $4 ]]
}

# A new full suite supersedes earlier results even on failure. Filtered suites never issue a proof.
bp_begin_tests()
{
    local proof
    BP_TEST_RECEIPT=
    # An affected run keeps the proof aside while its tests run (selftest-dispatch.mjs). It must not come back after this.
    for proof in runtime/log/current/threads/*.builder/current/tested-release.sha256{,.aside-*}
    do
        [[ ! -f $proof && ! -L $proof ]] || unlink -- "$proof" || return 1
    done
    [[ -s runtime/releases/current-receipt.json ]] || return 0
    BP_TEST_RECEIPT=$(sha256sum runtime/releases/current-receipt.json) || return 1
}

bp_record_tests()
{
    local builder=$1 builds
    [[ -n $BP_TEST_RECEIPT ]] || return 0
    [[ $(sha256sum runtime/releases/current-receipt.json) = "$BP_TEST_RECEIPT" ]] || { echo "Release changed during tests" >&2; return 1; }
    [[ -n $builder && -s $builder/frontend.json ]] || return 0
    builds=$(sha256sum "$builder/frontend.json") || return 1
    printf '%s %s\n' "${BP_TEST_RECEIPT%% *}" "${builds%% *}" > "$builder/tested-release.sha256"
}

# A scoped reload can replace a required service without changing the receipt.
bp_sweep_current()
{
    local prefix=$1 service
    local -n attempts=$2
    [[ $(sha256sum runtime/releases/current-receipt.json) == "$BP_TEST_RECEIPT" ]] || { echo "Release changed during tests" >&2; return 1; }
    for service in "${!attempts[@]}"
    do
        [[ $prefix.$service/current -ef ${attempts[$service]} ]] || { echo "Service restarted during tests: $service" >&2; return 1; }
    done
}

# Wait for the CLI's exit status on a pipe. A timeout checks the whole sweep, without
# adding a polling delay to short requests. Cancellation leaves running bodies to clean up.
bp_guarded_tests()
{
    local cli=$1 progress=$2 prefix=$3 services=$4 interval=${5:-5}
    local status code cancelled=0
    : > "$progress" || return 1
    while true
    do
        if IFS= read -r -t "$interval" status
        then
            break
        else
            code=$?
        fi
        ((code > 128)) || { echo "Lost test command status: $cli" >&2; return 1; }
        if (( !cancelled )) && ! bp_sweep_current "$prefix" "$services"
        then
            cancelled=1
            "$cli" selftest "--cancel=$progress" </dev/null >&2 || echo "Waiting for the original test command to finish" >&2
        fi
    done < <(
        code=0
        "$cli" selftest --benchmarks "--progress=$progress" > "$progress.result" 2>&1 || code=$?
        echo "$code"
    )
    cat "$progress.result" || return 1
    (( !cancelled && status == 0 ))
}
