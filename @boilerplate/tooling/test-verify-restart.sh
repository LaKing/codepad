#!/bin/bash
# Offline evidence matrix; never invokes a service or application.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/verify-restart.sh"
reject()
{
    if "$@"
    then
        echo 'Expected refusal was accepted' >&2
        exit 1
    fi
}
bp_restart_acknowledged 0 'result=ok verb=restart unit=project.service active=active'
reject bp_restart_acknowledged 1 'result=ok verb=restart unit=project.service'
reject bp_restart_acknowledged 0 'result=failed verb=restart unit=project.service'
reject bp_restart_acknowledged 0 'result=ok verb=start unit=project.service'
reject bp_restart_acknowledged 0 'READY'
reject bp_restart_acknowledged 0 'prefix result=ok verb=restart unit=project.service'
bp_fresh_run /old/run /new/run
reject bp_fresh_run /old/run /old/run
reject bp_fresh_run /old/run ''
bp_service_quiescent inactive 0 '' ''
bp_service_quiescent failed 0 '' ''
reject bp_service_quiescent active 0 '' ''
reject bp_service_quiescent inactive 123 '' ''
reject bp_service_quiescent inactive 0 /system.slice/project.service ''
reject bp_service_quiescent inactive 0 '' '1 /org/freedesktop/systemd1/job/1'

cd "$(dirname "${BASH_SOURCE[0]}")/../.."
tooling=$PWD/@boilerplate/tooling
mkdir -p runtime/temporary
scratch=$(mktemp -d "$PWD/runtime/temporary/test-release-proof-XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
cd "$scratch"
builder=runtime/log/current/threads/probe.builder/current
proof=$builder/tested-release.sha256
receipt=runtime/releases/current-receipt.json
mkdir -p "$builder" runtime/releases
echo receipt > "$receipt"
echo report > "$builder/frontend.json"
bp_begin_tests
bp_record_tests "$builder"
[[ $(cat "$proof") = "$(sha256sum "$receipt" | cut -d' ' -f1) $(sha256sum "$builder/frontend.json" | cut -d' ' -f1)" ]]
echo aside > "$proof.aside-1"
bp_begin_tests
[[ ! -s $proof && ! -e $proof.aside-1 ]]
echo changed > "$receipt"
reject bp_record_tests "$builder" 2>/dev/null
[[ ! -s $proof ]]

# The admin request must drain if the worker restarts, even with an unchanged receipt.
bp_begin_tests
prefix=runtime/log/current/threads/probe
mkdir -p "$prefix.worker/001" "$prefix.worker/002"
ln -s 001 "$prefix.worker/current"
# shellcheck disable=SC2034 # Passed to bp_sweep_current by name.
declare -A required=([builder]="$builder" [worker]="$prefix.worker/001")
progress=$scratch/progress
test_sweep_cli()
{
    [[ $1 == selftest ]] || return 2
    if [[ $2 == "--cancel=$progress" ]]
    then
        echo cancel >> cancelled
        return 0
    fi
    [[ $2 == --benchmarks && $3 == "--progress=$progress" && -f $progress ]] || return 2
    if [[ $mode == restart ]]
    then
        ln -sfn 002 "$prefix.worker/current"
        for ((i=0; i<200; i++))
        do
            [[ -f cancelled ]] && break
            sleep 0.01
        done
        [[ -f cancelled ]] || return 3
        echo drained
    fi
    echo result
    [[ $mode != failed ]]
}
bp_sweep_current "$prefix" required
mode=pass
result=$(bp_guarded_tests test_sweep_cli "$progress" "$prefix" required 0.05)
[[ $result == result ]]
mode=failed
reject bp_guarded_tests test_sweep_cli "$progress" "$prefix" required 0.05 > output
[[ $(cat output) == result && ! -e cancelled ]]
mode=restart
reject bp_guarded_tests test_sweep_cli "$progress" "$prefix" required 0.05 > output 2> error
[[ $(cat cancelled) == cancel && $(cat output) == $'drained\nresult' ]]
grep -q 'Service restarted during tests: worker' error
reject bp_sweep_current "$prefix" required 2>/dev/null
ln -sfn 001 "$prefix.worker/current"
echo next > "$receipt"
reject bp_sweep_current "$prefix" required 2>/dev/null
[[ ! -s $proof ]]
# Run the real unfiltered driver against an isolated registry. A green live suite on its own cannot issue a proof.
mkdir -p @boilerplate/tooling runtime/processes/cli
cp "$tooling"/{tests.sh,verify-restart.sh} @boilerplate/tooling/
printf 'worker\tservice\n' > runtime/processes/threads.list
cat > runtime/processes/cli/probe.worker <<'FAKE_CLI'
#!/bin/bash
case "$1" in
    eval) echo true ;;
    selftest) echo 'PASS proof/standalone (1ms)' ;;
    *) exit 2 ;;
esac
FAKE_CLI
chmod +x runtime/processes/cli/probe.worker
bp_begin_tests
bp_record_tests "$builder"
[[ -s $proof ]]
unset BP_VERIFY
node --input-type=module <<'SWEEP'
import net from "node:net";
import { execFileSync } from "node:child_process";
const server = net.createServer();
server.listen("runtime/processes/cli/ipc-worker.socket", () => {
    try {
        execFileSync("bash", ["@boilerplate/tooling/tests.sh", "--full"], { stdio: "inherit" });
    } finally {
        server.close();
    }
});
SWEEP
[[ ! -e $proof ]]
bp_begin_tests
bp_record_tests "$builder"
[[ -s $proof ]]
mv "$receipt" "$receipt.old"
bp_begin_tests
[[ ! -e $proof && -z $BP_TEST_RECEIPT ]]
echo 'restart evidence checks passed'
