#!/bin/bash
## Offline regression of stage-enter.sh: how a command enters the unit of a dynamic instance.
##   bash @boilerplate/tooling/test-stage-enter.sh <empty scratch-dir>
## systemctl, nsenter and /proc are stubs under <scratch-dir>, so no unit or namespace is reachable. Each case gives the
## successive answers for the main process (one line each, the last one repeats) and the state of the unit.
## Not covered here, only on a stage host: the real change of the main process after a restart.
## Prints `stage-enter checks passed` on success. Driven by selftest-cli/selftest@worker/stage-reload-offline.mjs.
set -uo pipefail
TOOLING=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
scratch=${1:?usage: test-stage-enter.sh <empty scratch-dir>}
mkdir -p "$scratch/bin" "$scratch/proc" && scratch=$(cd "$scratch" && pwd) || exit 1
export PIDS=$scratch/pids STATE=$scratch/state RAN=$scratch/ran ENTERED=$scratch/entered
export STAGE_SYSTEMCTL=$scratch/bin/systemctl STAGE_NSENTER=$scratch/bin/nsenter STAGE_PROC=$scratch/proc STAGE_ENTER_WAIT=2
cat > "$STAGE_SYSTEMCTL" << 'EOF'
#!/bin/bash
[ "$3" != ActiveState ] || { cat "$STATE"; exit 0; }
head -n 1 "$PIDS"
[ "$(wc -l < "$PIDS")" -le 1 ] || sed -i 1d "$PIDS"
EOF
## Process 13 passes the namespace check and is gone when nsenter opens it. The arguments up to LOGNAME= need root.
cat > "$STAGE_NSENTER" << 'EOF'
#!/bin/bash
echo "$2" >> "$ENTERED"
[ "$2" != 13 ] || { echo "nsenter: cannot open /proc/13/ns/net: No such file or directory" >&2; exit 1; }
while [[ "$1" != LOGNAME=* ]]; do shift; done
shift
exec "$@"
EOF
chmod +x "$scratch"/bin/*
namespaces() { local kind; mkdir -p "$scratch/proc/$1/ns"; for kind in net pid mnt; do ln -sfn "$kind:[$2]" "$scratch/proc/$1/ns/$kind"; done; }
namespaces self 1; namespaces 13 2; namespaces 20 2
## 11: systemd's helper process, already in the unit's other namespaces but still in the host's PID namespace.
namespaces 11 2; ln -sfn 'pid:[1]' "$scratch/proc/11/ns/pid"
source "$TOOLING/stage-enter.sh"

failed=0
## <name> <expression>: evaluated with the last output in $out and the exit code in $rc.
expect() { if eval "$2"; then echo "  ok   $1"; else failed=1; echo "  FAIL $1"; printf 'rc=%s\n%s\n' "$rc" "$out" | sed 's/^/       /'; fi; }
## <state> <main processes, space-separated> <command…>
enter()
{
    echo "$1" > "$STATE"; tr ' ' '\n' <<< "$2" > "$PIDS"; shift 2
    : > "$RAN"; : > "$ENTERED"
    out=$(stage_enter_unit unit.service "$@" 2>&1); rc=$?
}
ran() { [ "$(wc -l < "$RAN")" -eq "$1" ]; }
entered() { [ "$(paste -sd ' ' "$ENTERED")" = "$1" ]; }
says() { grep -qF -- "$1" <<< "$out"; }
## Leaves a trace, prints its arguments and exits with the first one.
command=(bash -c 'echo ran >> "$RAN"; printf "%s|" "$@"; exit "$0"')

enter active 20 "${command[@]}" 0 "two words" '$x'
expect "a running unit: the command runs once, its arguments unchanged" '[ $rc -eq 0 ] && ran 1 && [ "$out" = "two words|\$x|" ]'
enter active "13 20" "${command[@]}" 0
expect "the main process is gone when nsenter opens it: the present one is entered" '[ $rc -eq 0 ] && ran 1 && entered "13 20"'
enter active "0 99 11 20" "${command[@]}" 0
expect "no process, a vanished one and the starting helper are waited for and never entered" '[ $rc -eq 0 ] && ran 1 && entered 20'
enter active "20 20" "${command[@]}" 1
expect "a command that ran and failed is not repeated" '[ $rc -eq 1 ] && ran 1 && entered 20'
enter active "20 20" bash -c 'echo ran >> "$RAN"; echo "nsenter: cannot open /proc/13/ns/net: No such file or directory" >&2; exit 1'
expect "also when it prints what nsenter prints" '[ $rc -eq 1 ] && ran 1'
enter active "20 20" /nonexistent/command
expect "a command that does not exist is its own error" '[ $rc -eq 127 ] && entered 20'
enter failed "13 20" "${command[@]}" 0
expect "a unit that stopped is not tried again" '[ $rc -eq 1 ] && ran 0 && entered 13 && says "is not running (failed)" && says "the command did not start"'
enter inactive 0 "${command[@]}" 0
expect "a unit that never ran" '[ $rc -eq 1 ] && ran 0 && entered "" && says "is not running (inactive)"'
enter active 13 "${command[@]}" 0
expect "a unit that stays without a usable main process: the wait is bounded" '[ $rc -eq 1 ] && ran 0 && says "no command could enter it in 2 s" && says "the command did not start"'
enter active 20 cat < <(echo from-stdin)
expect "the command has the caller's input" '[ "$out" = from-stdin ]'

## The driver's client, with the unit in place of the caller's own process: a unit that cannot be entered is a refusal, not a lost reply.
mkdir -p "$scratch/tooling"
printf 'source %q\nstage_enter() { shift; stage_enter_unit unit.service "$@"; }\n' "$TOOLING/stage-enter.sh" > "$scratch/tooling/stage-enter.sh"
for case in "failed 0" "inactive 0" "active 0"
do
    echo "${case% *}" > "$STATE"; echo "${case#* }" > "$PIDS"
    out=$(node --input-type=module -e 'const { call } = await import(process.argv[1]); console.log(JSON.stringify(await call({ tooling: process.argv[2], instance: process.argv[2] }, "T.worker", ["selftest"])));' "$TOOLING/stage-selftest-call.mjs" "$scratch/tooling" 2>&1); rc=$?
    expect "the driver reads a refusal from a unit that is ${case% *} without a main process" '[ $rc -eq 0 ] && says "\"refused\":true" && says "\"complete\":false"'
done

[ "$failed" -eq 0 ] || { echo "stage-enter checks FAILED"; exit 1; }
echo "stage-enter checks passed"
