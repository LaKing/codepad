#!/bin/bash
## Offline regression of the modules tier's test step (stage-module-selftest.sh, stage-selftest-report.mjs).
##   bash @boilerplate/tooling/test-stage-module-selftest.sh <scratch-dir>
## A fake instance under <scratch-dir> whose runtime/processes/cli/T.<thread> are stubs: `worker` answers like a
## current thread (features over eval, several filters, --progress), `admin` like an older one (first filter
## only, no features), `doctag` refuses the connection. A request without a filter gets every line, as the runner
## runs everything it registers (the whole suite, --all). Each stub logs its arguments and prints the result lines
## of its fixture file that match a requested filter (`=<key>` exactly, as the runner's include/select.mjs). A
## fixture line `HEAVY <key> (<ms>ms)` is a heavy test: SKIP with the runner's reason under --skip-heavy, PASS
## otherwise. A fixture line `TW <line>` is a tree-wide guard: under --tree-wide it is held whatever the keys
## (unless HEAVY) and the summary line names it, as the CLI does. A request with a failure answers as the real CLI renders an Error (@system-modules/cli/run/command.mjs):
## the whole output inside one colour sequence, so its first result line starts with ESC[31m; the progress file
## stays plain, as the runner writes it. Over eval both answer the driver's snippets (stage-selftest-remote.mjs): the
## older one a probe without a feature and a prepared signal. Both answer --list. No application or thread is
## reachable. Overlap, cancellation and lost replies are test-stage-selftest-{parallel,cancel,replies}.mjs.
## Prints `stage-module-selftest checks passed` on success. Driven by selftest-cli/selftest@worker/stage-module-selftest-offline.mjs.
set -uo pipefail
TOOLING=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
scratch=${1:?usage: test-stage-module-selftest.sh <scratch-dir>}
mkdir -p "$scratch" && scratch=$(cd "$scratch" && pwd) || exit 1
inst=$scratch/instance
calls=$scratch/calls.log
rm -rf "$inst" "$calls"
mkdir -p "$inst/@boilerplate/tooling" "$inst/runtime/processes/cli" "$inst/fixture"
printf 'export NODE_BIN=%q\n' "$(command -v node)" > "$inst/@boilerplate/tooling/stage-node-env.sh"

## <thread> <new|old>: a CLI stub. A filter matches a fixture line whose key contains it, as the runner does.
stub()
{
    cat > "$inst/runtime/processes/cli/T.$1" << EOF
#!/bin/bash
if [ "\$1" = eval ]
then
    echo "$1 eval" >> "$calls"
    features='"filters","list","skip-heavy","first","progress","expect-write","cancel"'
    extra=\$(cat "$inst/fixture/features" 2> /dev/null) && [ -n "\$extra" ] && features+=",\"\$extra\""
    [ "$2" = new ] || features=""
    case "\$2" in *"function prepare("*) echo '{"prepared":true}';; *) echo "{\"identity\":\"$1\",\"features\":[\$features],\"lanes\":null,\"running\":null,\"inFlight\":null,\"request\":false}";; esac
    echo "... DONE"; exit 0
fi
[ "\$*" != "selftest --list" ] || { echo "$1 list" >> "$calls"; sed -E 's/^(TW )?(PASS|FAIL|HEAVY) (\S+).*/RUN \3/' "$inst/fixture/$1.lines"; printf '... DONE\n'; exit 0; }
echo "$1 \$*" >> "$calls"
shift; progress=""; keys=(); skipheavy=0; treewide=0
for a; do case "\$a" in --progress=*) progress=\${a#--progress=};; --skip-heavy) skipheavy=1;; --tree-wide) treewide=1;; --*) ;; *) keys+=("\$a");; esac; done
[ "$2" = new ] || keys=("\${keys[0]}")
[ \${#keys[@]} -gt 0 ] || [ \$treewide -eq 1 ] || keys=("")
rc=0; out=""; guards=""
while IFS= read -r line; do
    tw=0; heavy=0
    case "\$line" in "TW "*) tw=1; line=\${line#TW };; esac
    key=\$(echo "\$line" | cut -d' ' -f2)
    case "\$line" in HEAVY*) heavy=1; [ \$skipheavy -eq 1 ] && line="SKIP \$key — heavy; left out of a per-issue module run (--skip-heavy), the full suite runs it: 99 s measured (0ms)" || line="PASS \${line#HEAVY }";; esac
    held=0
    for k in "\${keys[@]}"; do
        case "\$k" in =*) [ "\$key" = "\${k#=}" ] || continue;; *) case "\$key" in *"\$k"*) ;; *) continue;; esac;; esac
        held=1; break
    done
    [ \$held -eq 1 ] || { [ \$tw -eq 1 ] && [ \$treewide -eq 1 ] && [ \$heavy -eq 0 ]; } || continue
    [ \$tw -eq 0 ] || [ \$treewide -eq 0 ] || guards+=" \$key"
    out+="\$line"\$'\n'; [ -n "\$progress" ] && echo "\$line" >> "\$progress"; [[ "\$line" == FAIL* ]] && rc=1
done < "$inst/fixture/$1.lines"
summary="$1: done"; [ -z "\$guards" ] || summary="$1: 0 tests, \$rc failed; tree-wide:\$guards"
[ \$rc -eq 0 ] && { printf '%s' "\$out"; echo "\$summary"; printf '\033[92m... DONE\033[0m\n'; exit 0; }
printf '\\033[31m%s%s\\033[0m\\n\\033[91m... FAILED\\033[0m\\n' "\$out" "\$summary"; exit 1
EOF
    chmod +x "$inst/runtime/processes/cli/T.$1"
}
stub worker new
stub admin old
printf '#!/bin/bash\necho "doctag $*" >> "%s"\necho "connect ECONNREFUSED ipc-doctag.socket" >&2\nexit 1\n' "$calls" > "$inst/runtime/processes/cli/T.doctag"
chmod +x "$inst/runtime/processes/cli/T.doctag"
cat > "$inst/fixture/worker.lines" << 'EOF'
PASS alpha/one (120ms)
HEAVY alpha/slow (99000ms)
PASS beta/two (30ms)
EOF
cat > "$inst/fixture/admin.lines" << 'EOF'
PASS alpha/admin-one (5ms)
PASS beta/admin-two (6ms)
EOF
if [ "$(id -u)" -eq 0 ]
then
    touch "$calls"
    chown -R codepad:codepad "$scratch"
fi

failed=0
pass() { echo "  ok   $1"; }
fail() { failed=1; echo "  FAIL $1"; printf '%s\n' "$2" | sed 's/^/       /'; }
expect() { local name="$1"; shift; if "$@"; then pass "$name"; else fail "$name" "$out"$'\n'"-- calls:"$'\n'"$(cat "$calls" 2> /dev/null)"; fi; }
drive() { : > "$calls"; out=$(bash "$TOOLING/stage-module-selftest.sh" "$inst" T "$@" 2>&1); rc=$?; }
report() { printf '%s\n' "$out" | sed -n '/^== .*selftest.report$/{n;p}'; }
## <node expression over r, the parsed report>: true when it holds.
holds() { report | node -e 'const r = JSON.parse(require("fs").readFileSync(0, "utf8")); process.exit(new Function("r", "return " + process.argv[1])(r) ? 0 : 1)' "$1"; }

drive col/alpha col/beta core col/gamma
expect "several filters: one request to a current thread, with --skip-heavy and --progress" bash -c '[ "$(grep -c "^worker selftest" "$1")" -eq 1 ] && grep -qE "^worker selftest alpha/ beta/ gamma/ --skip-heavy --progress=.*/runtime/modules-tier/progress\." "$1"' _ "$calls"
expect "an older thread gets one plain request per filter, no --everywhere" bash -c '[ "$(grep -c "^admin selftest" "$1")" -eq 3 ] && grep -qx "admin selftest alpha/" "$1" && ! grep -q -- "--everywhere" "$1"' _ "$calls"
expect "results stream with the thread's name" grep -q "^worker: PASS alpha/one (120ms)" <<< "$out"
expect "a refusing thread is skipped" grep -q "^doctag: not running" <<< "$out"
expect "exit 0 when nothing failed" test "$rc" -eq 0
expect "the report carries ms and thread" holds 'r.some((e) => e.test === "alpha/one" && e.ms === 120 && e.thread === "worker") && r.some((e) => e.test === "beta/admin-two" && e.thread === "admin")'
expect "a heavy skip is in the report with its reason" holds 'r.some((e) => e.test === "alpha/slow" && e.skipped === true && /heavy/.test(e.reason))'
expect "a module without tests and the core filter are named" holds 'r.some((e) => e.test === "gamma/no-selftests") && r.some((e) => e.test === "core/no-module-tests" && !e.thread)'
expect "a green drive leaves no failures recorded" bash -c '! [ -s "$1" ]' _ "$inst/runtime/modules-tier/selftest-failed.tsv"
expect "no progress file is left" bash -c '! ls "$1"/progress.* > /dev/null 2>&1' _ "$inst/runtime/modules-tier"

echo 'FAIL beta/admin-two — model fixture save failed: invalid phone [_id=42] (7ms)' > "$inst/fixture/admin.lines"
drive col/alpha col/beta
expect "a failure in a later filter is still reported, exit 1" bash -c '[ '"$rc"' -eq 1 ] && grep -q "^FAIL beta/admin-two" <<< "$1"' _ "$out"
expect "the failure keeps its message in the report" holds 'r.some((e) => e.test === "beta/admin-two" && /invalid phone/.test(e.error))'
expect "the failure is recorded for the next drive" grep -qxP 'admin\tbeta/admin-two' "$inst/runtime/modules-tier/selftest-failed.tsv"

drive col/beta
expect "the next drive asks the failed thread first and passes --first" bash -c '[ "$(grep -m1 " selftest" "$1" | cut -d" " -f1)" = admin ] && grep -q -- "--first=beta/admin-two" "$1"' _ "$calls"
expect "the single-filter form still works" bash -c 'grep -qE "^worker selftest beta/ --skip-heavy --first=beta/admin-two --progress=" "$1"' _ "$calls"

drive --all
expect "--all: one request per thread, no filter, no --skip-heavy, no --first" bash -c 'grep -qE "^worker selftest --progress=" "$1" && grep -qx "admin selftest" "$1" && [ "$(grep -c " selftest" "$1")" -eq 2 ] && ! grep -qE -- "--skip-heavy|--first=" "$1"' _ "$calls"
expect "--all: every test of every running thread is in the report" holds 'r.some((e) => e.test === "alpha/one") && r.some((e) => e.test === "beta/two") && r.some((e) => e.test === "beta/admin-two" && e.error) && !r.some((e) => /no-selftests|no-module-tests/.test(e.test))'
expect "--all: a failure exits 1 and the summary names the full suite" bash -c '[ '"$rc"' -eq 1 ] && grep -q "^full suite: 3 passed, 1 failed, 0 skipped on every running thread" <<< "$1"' _ "$out"
expect "--all: a heavy test runs" holds 'r.some((e) => e.test === "alpha/slow" && !e.skipped && e.ms === 99000)'
expect "--all records its failures apart from the tier's" bash -c 'grep -qxP "admin\tbeta/admin-two" "$1/full-suite-failed.tsv" && grep -qxP "admin\tbeta/admin-two" "$1/selftest-failed.tsv"' _ "$inst/runtime/modules-tier"
expect "--all: the inventory is a request of its own, to the thread that has --list" bash -c '[ "$(grep -c " list$" "$1")" -eq 1 ] && grep -qx "worker list" "$1"' _ "$calls"
expect "--all: the timing lines name the phase, the longest test and the critical path" bash -c 'grep -q "^timing: phase middle " <<< "$1" && grep -q "^timing:   worker .*longest alpha/slow 99.0 s" <<< "$1" && grep -q "^timing: critical path .*middle admin" <<< "$1"' _ "$out"
drive --tests "worker/(not-run)"
expect "a rerun of the (not-run) entry of a stopped suite stays red: it names no test" bash -c '[ '"$rc"' -eq 1 ] && grep -q "^FAIL worker/(not-run) — no running thread reported this test" <<< "$1"' _ "$out"
STAGE_SELFTEST_JOBS=17 drive --all
expect "a job count outside 1 to 16 is refused before any thread is asked" bash -c '[ '"$rc"' -eq 2 ] && ! [ -s "$1" ]' _ "$calls"
drive --all col/alpha
expect "--all beside a filter is refused before any thread is asked" bash -c '[ '"$rc"' -eq 2 ] && ! [ -s "$1" ]' _ "$calls"

## Named tests: a key whose name repeats its module (a basename filter `service-fox-technician/` matches nothing),
## a key that is a prefix of another, a heavy test and a key no thread registers.
cat > "$inst/fixture/worker.lines" << 'EOF'
PASS alpha/one (120ms)
PASS alpha/one-2 (8ms)
HEAVY alpha/slow (99000ms)
PASS service/service-fox-technician (40ms)
EOF
drive --tests service/service-fox-technician alpha/one alpha/slow nosuch/key alpha/one
expect "--tests: one request to a current thread, each key exact and once, no --skip-heavy, no --first" bash -c '[ "$(grep -c "^worker selftest" "$1")" -eq 1 ] && grep -qE "^worker selftest =service/service-fox-technician =alpha/one =alpha/slow =nosuch/key --progress=" "$1" && ! grep -qE -- "--skip-heavy|--first=" "$1"' _ "$calls"
expect "--tests: an older thread without exact selection is not asked" bash -c '! grep -q "^admin selftest" "$1" && grep -q "^admin: older runner" <<< "$2"' _ "$calls" "$out"
expect "--tests: the exact key runs, a longer key it prefixes does not" holds 'r.some((e) => e.test === "service/service-fox-technician" && !e.error && !e.skipped && e.thread === "worker") && r.some((e) => e.test === "alpha/one") && !r.some((e) => e.test === "alpha/one-2")'
expect "--tests: a named heavy test runs, not skipped" holds 'r.some((e) => e.test === "alpha/slow" && !e.skipped && e.ms === 99000)'
expect "--tests: an unknown key is a failure, exit 1" bash -c '[ '"$rc"' -eq 1 ] && grep -q "^FAIL nosuch/key — no running thread reported this test" <<< "$1"' _ "$out"
expect "--tests: the unknown key is a failed report entry naming the threads not asked" holds 'r.filter((e) => e.test === "nosuch/key").length === 1 && r.some((e) => e.test === "nosuch/key" && /older threads not asked: admin/.test(e.error) && !e.thread && !e.skipped)'
expect "--tests: the report has the modules tier's format" bash -c 'grep -qx "== $2/runtime/selftest.report" <<< "$1" && grep -q "^named tests: 3 passed, 1 failed, 0 skipped for service/service-fox-technician alpha/one alpha/slow nosuch/key" <<< "$1"' _ "$out" "$inst"
expect "--tests: every report entry has only the fields devpanel reads" holds 'Array.isArray(r) && r.length === 4 && r.every((e) => typeof e.test === "string" && Object.keys(e).every((k) => ["test", "error", "skipped", "reason", "note", "ms", "thread", "module"].includes(k)))'
expect "--tests records its failures apart from the tier's" bash -c 'grep -qxP -- "-\tnosuch/key" "$1/named-tests-failed.tsv" && grep -qxP "admin\tbeta/admin-two" "$1/selftest-failed.tsv" && ! grep -q nosuch "$1/selftest-failed.tsv"' _ "$inst/runtime/modules-tier"
drive --tests alpha/one service/service-fox-technician
expect "--tests: known keys only, exit 0" bash -c '[ '"$rc"' -eq 0 ] && ! grep -q "^FAIL" <<< "$1"' _ "$out"
## A failing named test in first position: its FAIL line is the one that carries the CLI's colour sequence.
printf '%s\n' 'FAIL alpha/broken — expected 1, got 2 (28ms)' 'PASS alpha/one (120ms)' > "$inst/fixture/worker.lines"
drive --tests alpha/broken alpha/one
expect "--tests: a first failing test keeps its error and thread, no false 'no running thread' entry" holds 'r.filter((e) => e.test === "alpha/broken").length === 1 && r.some((e) => e.test === "alpha/broken" && /expected 1, got 2/.test(e.error) && e.thread === "worker" && e.ms === 28)'
expect "--tests: the first failure is printed once, exit 1, and counted" bash -c '[ '"$rc"' -eq 1 ] && ! grep -q "no running thread" <<< "$1" && grep -q "^named tests: 1 passed, 1 failed, 0 skipped" <<< "$1"' _ "$out"
drive col/alpha
expect "a filter run counts and reports a colour-prefixed first failure" bash -c 'grep -q "^modules tier: 1 passed, 1 failed" <<< "$1"' _ "$out"
expect "a filter run records the first failure for the next drive" grep -qxP 'worker\talpha/broken' "$inst/runtime/modules-tier/selftest-failed.tsv"
expect "a filter run keeps the failure of a module that it does not select, without --first for it" bash -c 'grep -qxP "admin\tbeta/admin-two" "$1" && ! grep -q -- "--first=beta/" "$2"' _ "$inst/runtime/modules-tier/selftest-failed.tsv" "$calls"
drive --tests
expect "--tests without a key is refused before any thread is asked" bash -c '[ '"$rc"' -eq 2 ] && ! [ -s "$1" ]' _ "$calls"
drive --tests alpha/one --all
expect "--tests with a flag as a key is refused" bash -c '[ '"$rc"' -eq 2 ] && ! [ -s "$1" ]' _ "$calls"

## Tree-wide guards: the current thread lists the feature (fixture/features); a fixture line `TW <line>` is a
## declared guard, held under --tree-wide whatever the keys unless it is HEAVY, and named in the summary line.
echo tree-wide > "$inst/fixture/features"
: > "$inst/runtime/modules-tier/selftest-failed.tsv"
cat > "$inst/fixture/worker.lines" << 'EOF'
PASS alpha/one (120ms)
TW PASS delta/sweep (535ms)
TW HEAVY epsilon/big (99000ms)
PASS beta/two (30ms)
EOF
echo 'PASS alpha/admin-one (5ms)' > "$inst/fixture/admin.lines"
drive col/alpha
expect "tree-wide: a current thread gets --tree-wide beside its filter" grep -qE "^worker selftest alpha/ --skip-heavy --tree-wide --progress=" "$calls"
expect "tree-wide: an older thread never gets --tree-wide" bash -c 'grep -qx "admin selftest alpha/" "$1" && ! grep -q -- "--tree-wide" <(grep "^admin" "$1")' _ "$calls"
expect "tree-wide: a guard whose module no filter names runs, marked treeWide" holds 'r.some((e) => e.test === "delta/sweep" && !e.skipped && !e.error && e.treeWide === true && e.thread === "worker") && !r.some((e) => e.test === "beta/two")'
expect "tree-wide: a heavy guard is not pulled into a module drive" holds '!r.some((e) => e.test === "epsilon/big")'
expect "tree-wide: the summary names the guards outside the filters with their time" grep -qx "tree-wide guards outside the filters: 1 (535 ms): delta/sweep (worker)" <<< "$out"
expect "tree-wide: a green guard leaves the drive green" test "$rc" -eq 0
drive core
expect "root-only: the current thread is asked for the guards alone, the older thread not at all" bash -c 'grep -qE "^worker selftest --skip-heavy --tree-wide --progress=" "$1" && ! grep -q "^admin selftest" "$1" && grep -q "^admin: no module filter and no tree-wide guards, not asked" <<< "$2"' _ "$calls" "$out"
expect "root-only: exit 0" test "$rc" -eq 0
expect "root-only: the guard runs beside the core entry, no module test" holds 'r.some((e) => e.test === "delta/sweep" && e.treeWide) && r.some((e) => e.test === "core/no-module-tests") && !r.some((e) => e.test === "alpha/one")'
printf '%s\n' 'PASS alpha/one (120ms)' 'TW FAIL delta/sweep — UNCLASSIFIED compile site(s): @x-modules/y/run/z.mjs (12ms)' > "$inst/fixture/worker.lines"
drive col/alpha
expect "a failing guard: exit 1, its line keeps the file it names" bash -c '[ '"$rc"' -eq 1 ] && grep -q "^FAIL delta/sweep — UNCLASSIFIED compile site(s): @x-modules/y/run/z.mjs" <<< "$1"' _ "$out"
expect "a failing guard: the report entry keeps the file and the mark" holds 'r.some((e) => e.test === "delta/sweep" && /@x-modules\/y\/run\/z\.mjs/.test(e.error) && e.treeWide === true)'
expect "a failing guard: the drive says it may be inherited from the committed tree" grep -q "^tree-wide guard failed: delta/sweep — .*inherited from the committed tree" <<< "$out"
printf '%s\n' 'PASS alpha/one (120ms)' 'TW PASS delta/sweep (25000ms)' > "$inst/fixture/worker.lines"
drive col/alpha
expect "a guard time over the budget: the summary says so and the drive stays green" bash -c '[ '"$rc"' -eq 0 ] && grep -qx "tree-wide guards outside the filters: 1 (25000 ms): delta/sweep (worker) — over the 20 s budget of tree-wide guards in a foreign drive (ownDriveOnly, @boilerplate-loaders/selftest/module.md)" <<< "$1"' _ "$out"
drive --all
expect "--all sends no --tree-wide" bash -c '! grep -q -- "--tree-wide" "$1"' _ "$calls"
drive --tests alpha/one
expect "--tests sends no --tree-wide" bash -c '! grep -q -- "--tree-wide" "$1"' _ "$calls"
expect "--tests runs no guard it was not named" holds '!r.some((e) => e.test === "delta/sweep")'

## The features probe saw a service. Losing it later must fail even if another thread answered the same key.
cat > "$inst/runtime/processes/cli/T.zservice" <<'EOF'
#!/bin/bash
if [ "$1" = eval ]
then
    echo '{"identity":"zservice","task":false,"features":["filters","list","skip-heavy","first","progress","cancel"]}'
    echo "... DONE"
    exit 0
fi
echo "connect ECONNREFUSED ipc-zservice.socket" >&2
exit 1
EOF
chmod +x "$inst/runtime/processes/cli/T.zservice"
drive --tests alpha/one
expect "--tests: a lost service cannot pass on another thread's answer" test "$rc" -eq 1
expect "the lost service and the other thread's answer are both reported" holds 'r.some(e => e.test === "zservice/(incomplete)" && e.error) && r.some(e => e.test === "alpha/one" && e.thread === "worker")'
drive col/gamma
expect "a filter with a lost service fails even if the module has no tests" test "$rc" -eq 1
expect "the filtered drive names the lost service" holds 'r.some(e => e.test === "zservice/(incomplete)" && e.error)'
rm "$inst/runtime/processes/cli/T.zservice"

printf '#!/bin/bash\necho "connect ECONNREFUSED ipc-worker.socket" >&2\nexit 1\n' > "$inst/runtime/processes/cli/T.worker"
drive col/gamma
expect "an unreachable worker fails the drive instead of reading as a module without tests" bash -c '[ '"$rc"' -eq 1 ] && grep -q "^FAIL worker/(unreachable)" <<< "$1"' _ "$out"
drive --all
expect "--all: an unreachable worker fails the whole suite too" bash -c '[ '"$rc"' -eq 1 ] && grep -q "^FAIL worker/(unreachable)" <<< "$1"' _ "$out"
drive --tests alpha/one
expect "--tests: an unreachable worker fails, the key with it" bash -c '[ '"$rc"' -eq 1 ] && grep -q "^FAIL worker/(unreachable)" <<< "$1" && grep -q "^FAIL alpha/one — " <<< "$1"' _ "$out"

rm -rf "$inst" "$calls"
[ "$failed" -eq 0 ] && echo "stage-module-selftest checks passed"
exit "$failed"
