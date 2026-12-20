#!/bin/bash
## Offline regression of reload.sh --waves, the scoped branch of quick-deploy.sh: the threads restart wave by wave in the
## given order, and a wave that cannot be trusted is refused before the first restart.
##   bash @boilerplate/tooling/test-reload-waves.sh <scratch-dir>
## The real reload.sh runs in a fake instance under <scratch-dir>. The thread CLIs, the runtime helper and ready.sh are
## stubs, so no application, service or thread is reachable. A restarted task leaves its completed line and no process.
## Prints `reload waves checks passed` on success. Driven by selftest-cli/selftest@worker/stage-reload-offline.mjs.
set -uo pipefail
TOOLING=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
scratch=${1:?usage: test-reload-waves.sh <scratch-dir>}
mkdir -p "$scratch" && scratch=$(cd "$scratch" && pwd) || exit 1
inst=$scratch/instance
run=$inst/runtime/log/run
calls=$scratch/calls.log
rm -rf "$inst"
mkdir -p "$inst/@boilerplate/tooling" "$inst/runtime/processes/cli" "$run/threads"
cp "$TOOLING"/{reload,verify-restart}.sh "$inst/@boilerplate/tooling/"
printf 'bp_runtime_paths() { BP_RUNTIME_HELPER=%q; }\n' "$scratch/helper.sh" > "$inst/@boilerplate/runtime.sh"
printf 'echo %q\n' "$run" > "$scratch/helper.sh"
printf 'exit "${STUB_READY_RC:-0}"\n' > "$inst/@boilerplate/tooling/ready.sh"
cat > "$scratch/cli.sh" << 'EOF'
#!/bin/bash
name=$(basename "$0")
t=${name#app.}
run=$(cd "$(dirname "$0")/../../log/run" && pwd)
case "$1 ${2-}" in
    "eval ß.READY") [[ ${STUB_NOT_READY-} != "$t" ]] && echo true || echo false ;;
    "eval "*) echo "$t" ;;
    "restart "*)
        t=${2:-$t}
        echo "$t" >> "$STUB_CALLS"
        attempt=$run/threads/app.$t/$(($(find "$run/threads/app.$t" -mindepth 1 -maxdepth 1 -type d | wc -l) + 1))
        mkdir -p "$attempt"
        true & gone=$!
        wait
        echo "{\"pid\":$gone}" > "$attempt/process.json"
        ln -sfn "$attempt" "$run/threads/app.$t/current"
        ! grep -q "^$t"$'\ttask' "$run/../../processes/threads.list" || echo "# $t [task] completed" >> "$run/project.log"
        ;;
esac
EOF
chmod +x "$scratch/cli.sh"
: > "$run/project.log"
for line in worker:service admin:service login:service builder:task doctag:task hmr:manual
do
    t=${line%%:*}
    printf '%s\t%s\n' "$t" "${line#*:}" >> "$inst/runtime/processes/threads.list"
    cp "$scratch/cli.sh" "$inst/runtime/processes/cli/app.$t"
    mkdir -p "$run/threads/app.$t/1"
    ln -sfn "$run/threads/app.$t/1" "$run/threads/app.$t/current"
done
## A task that still runs: this test's own process.
echo "{\"pid\":$$}" > "$run/threads/app.doctag/1/process.json"

failed=0
ran=0
## waves <name> <exit> <restarted threads in order> <text in the output> <arguments...>
waves()
{
    local name=$1 want=$2 order=$3 text=$4 out rc=0 got
    shift 4
    : > "$calls"
    out=$(STUB_CALLS=$calls NODE_BIN=bash bash "$inst/@boilerplate/tooling/reload.sh" "$@" 2>&1) || rc=$?
    got=$(paste -sd' ' "$calls")
    ran=$((ran + 1))
    if [[ $rc -eq $want && $got = "$order" && $out = *"$text"* ]]; then echo "  ok   $name"; else failed=1; echo "  FAIL $name: exit $rc, restarted <$got>"; printf '%s\n' "$out" | sed 's/^/       /'; fi
}
waves 'the builder task completes before its serving thread restarts' 0 'builder login' 'wave 1 ready: builder' --waves 'builder;login'
waves 'the threads of one wave restart together' 0 'admin worker login' 'reload: restarted admin (service), worker (service), login (service)' --waves 'admin,worker;login'
STUB_NOT_READY=admin waves 'a wave that is not ready stops the next one' 1 'admin' 'RELOAD FAILED: wave 1: admin' --waves 'admin;login' --timeout 1
STUB_READY_RC=1 waves 'the instance is not ready afterwards' 1 'worker' 'RELOAD FAILED: the instance is not ready after the reload' --waves worker
waves 'a running task is refused' 1 '' 'reason doctag is still running' --waves 'worker;doctag'
waves 'an unknown thread is refused' 1 '' 'reason ghost is not a thread of this instance' --waves 'worker;ghost'
waves 'a manual thread is refused' 1 '' 'reason hmr is a manual thread' --waves 'worker,hmr'
waves 'a thread named twice is refused' 1 '' 'reason worker is named twice' --waves 'worker;worker'
waves 'a malformed list is a usage error' 2 '' 'is not a list of threads' --waves 'worker;;admin'
waves 'waves and paths exclude each other' 2 '' 'takes no paths' --waves worker fx-modules/alpha
waves 'waves and --plan exclude each other' 2 '' 'no plan option' --waves worker --plan
[[ $ran -eq 11 && $failed -eq 0 ]] || { echo 'reload waves checks FAILED'; exit 1; }
echo 'reload waves checks passed'
