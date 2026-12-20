#!/bin/bash
## Offline regression of hmr.sh start and apply.
##   bash @boilerplate/tooling/test-hmr-start.sh <scratch-dir>
## A fake authoring checkout under <scratch-dir> and stub `ssh` and `rsync` first on PATH. Every remote step is logged,
## one line each (`cli <arguments>`, `sh <command>`, `rsync <destination>`), and answered from the case's fixture files:
## <scratch-dir>/answers/<word> holds the text of `cli.sh vite-hmr <word>` (or `eval`), <word>.exit its exit code, and
## <word>.2 the text from the second call on; `state` is what `cat …/state.json` prints. Nothing remote is reached.
## Not covered: a real older framework. Its cases prove the comparison hmr.sh makes before the hold and before the
## rebuild; a session replaced after that comparison is not refused (hmr.sh head, "Limit"), and nothing here claims so.
## Prints `hmr-start checks passed` on success. Driven by selftest-cli/selftest@worker/hmr-start-offline.mjs.
set -uo pipefail
TOOLING=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
scratch=${1:?usage: test-hmr-start.sh <scratch-dir>}
mkdir -p "$scratch" && scratch=$(cd "$scratch" && pwd) || exit 1
tree=$scratch/tree
answers=$scratch/answers
calls=$scratch/calls.log
session=$tree/runtime/temporary/hmr-session.env
rm -rf "$tree" "$answers" "$scratch/bin"
mkdir -p "$tree/@boilerplate" "$tree/app-modules/shop/vue" "$tree/app-modules/shop/channel" "$scratch/bin" "$answers"
echo "export default {}" > "$tree/app-modules/shop/channel/Shop.mjs"
echo "<template/>" > "$tree/app-modules/shop/vue/Shop.vue"
echo "stage codepad@stage.test /srv/inst" > "$tree/deployments.txt"

cat > "$scratch/bin/ssh" << 'STUB'
#!/bin/bash
command="${*: -1}"
answer()
{
    local word="$1" n file
    n=$(($(cat "$ANSWERS/$word.count" 2> /dev/null || echo 0) + 1))
    echo "$n" > "$ANSWERS/$word.count"
    file="$ANSWERS/$word"
    if [[ $n -gt 1 && -e "$ANSWERS/$word.2" ]]; then file="$ANSWERS/$word.2"; fi
    if [[ -e "$file" ]]; then cat "$file"; fi
    exit "$(cat "$ANSWERS/$word.exit" 2> /dev/null || echo 0)"
}
case "$command" in
    *"cli.sh vite-hmr "*)
        echo "cli ${command#*cli.sh vite-hmr }" >> "$CALLS"
        word="${command#*cli.sh vite-hmr }"
        answer "${word%% *}"
        ;;
    *"cli.sh eval "*)
        echo "cli eval" >> "$CALLS"
        answer eval
        ;;
    cat\ /*state.json)
        echo "sh state" >> "$CALLS"
        answer state
        ;;
    rm\ -rf\ --\ *)
        echo "sh $command" >> "$CALLS"
        exit "$(cat "$ANSWERS/rm.exit" 2> /dev/null || echo 0)"
        ;;
    *)
        echo "sh $command" >> "$CALLS"
        cat > /dev/null
        ;;
esac
STUB
cat > "$scratch/bin/rsync" << 'STUB'
#!/bin/bash
echo "rsync ${*: -1}" >> "$CALLS"
if [[ -e "$ANSWERS/rsync.err" ]]; then cat "$ANSWERS/rsync.err" >&2; fi
if [[ -e "$ANSWERS/rsync.exit" ]]; then exit "$(cat "$ANSWERS/rsync.exit")"; fi
STUB
chmod +x "$scratch/bin/ssh" "$scratch/bin/rsync"

failed=0
pass() { echo "  ok   $1"; }
fail() { failed=1; echo "  FAIL $1"; printf '%s\n' "$2" | sed 's/^/       /'; }
expect() { local name="$1"; shift; if "$@"; then pass "$name"; else fail "$name" "rc=$rc"$'\n'"$out"$'\n'"-- calls:"$'\n'"$(cat "$calls" 2> /dev/null)"; fi; }
## A case starts with no answers and no session; then `say <word> <text> [exit]`.
fresh() { rm -f "$answers"/* "$session"; }
say() { printf '%s\n' "$2" > "$answers/$1"; if [[ -n "${3:-}" ]]; then echo "$3" > "$answers/$1.exit"; fi; }
again() { printf '%s\n' "$2" > "$answers/$1.2"; }
## stdin is closed: the ssh stub swallows a heredoc with `cat`, which would wait forever on a caller's open pipe
## (the selftest's execFile leaves one).
hmr() { : > "$calls"; rm -f "$answers"/*.count; out=$(cd "$tree" && PATH="$scratch/bin:$PATH" CALLS="$calls" ANSWERS="$answers" HMR_SOURCE="$tree" bash "$TOOLING/hmr.sh" "$@" 2>&1 < /dev/null); rc=$?; }
called() { grep -q -- "$1" "$calls"; }
not_called() { ! grep -q -- "$1" "$calls"; }
says() { [[ "$out" == *"$1"* ]]; }
says_not() { [[ "$out" != *"$1"* ]]; }
## The whole output is exactly $1, apart from the sync's progress lines.
only() { [[ "$(grep -v '^hmr: synced ' <<< "$out")" == "$1" ]]; }
failed_rc() { [[ $rc -ne 0 ]]; }
ok_rc() { [[ $rc -eq 0 ]]; }
## The line number of the first call matching $1.
at() { grep -n -m1 -- "$1" "$calls" | cut -d: -f1; }
before() { local a b; a=$(at "$1"); b=$(at "$2"); [[ -n "$a" && -n "$b" && $a -lt $b ]]; }
count() { grep -c -- "$1" "$calls"; }
hint="the running session must be stopped by its user or expire; then run hmr.sh start"
new_status=$'vite-hmr: stopped\nstarts: from uploaded sources'
old_status="vite-hmr: stopped"
link="https://x.test:8443/__vite_hmr/enable?token=t1"
record() { printf '{\n    "active": true,\n    "session": "%s",\n    "enableUrl": "%s",\n    "startedAt": "%s",\n    "expiresAt": null\n}\n' "$1" "$2" "$3"; }
## A session file as a start writes it: <session id> <legacy>.
bound() { mkdir -p "$(dirname "$session")"; printf 'ENV_NAME=stage\nHOST=stage.test\nPROJECT=/srv/inst\nBUILDNAME=admin\nSESSION_ID=%q\nBASE=%q\nLEGACY=%q\nSTARTED_AT=2026\n' "$1" "/srv/inst/base" "$2" > "$session"; }

echo "start, framework with uploaded sources:"
fresh
say status "$new_status"
say start "enable: $link"
hmr start stage admin
expect "succeeds" ok_rc
expect "the overlay goes into the start's own upload" called "^rsync codepad@stage.test:/srv/inst/runtime/temporary/hmr-uploads/[0-9a-f]\{16\}/src/$"
expect "so do the application collections" called "^rsync codepad@stage.test:/srv/inst/runtime/temporary/hmr-uploads/[0-9a-f]\{16\}/sources/$"
expect "nothing goes into the shared build folder" not_called "temporary/hmr/admin"
expect "both are uploaded before the start" before "/sources/$" "^cli start"
expect "the start names the upload" called "^cli start admin --upload [0-9a-f]\{16\}$"
id=$(sed -n 's/^cli start admin --upload //p' "$calls")
expect "the session file names the session and its base" grep -qx "BASE=/srv/inst/runtime/temporary/hmr/admin/session-$id" "$session"
expect "no composition is asked" not_called "cli eval"
expect "a started upload is left to the worker" not_called "rm -rf -- /srv/inst/runtime/temporary/hmr-uploads"

fresh
say status "$new_status"
echo 23 > "$answers/rsync.exit"
hmr start stage admin
expect "a failed transfer fails" failed_rc
expect "…in exactly one message" only "hmr: the upload to stage.test failed (exit 23); nothing started, the upload removed"

fresh
say status "$new_status"
echo 23 > "$answers/rsync.exit"
echo "rsync: simulated transfer failed: broken pipe" > "$answers/rsync.err"
hmr start stage admin
expect "a noisy transfer: the tool's line passed through, then exactly one hmr: line" eval 'failed_rc && only "rsync: simulated transfer failed: broken pipe"$'"'"'\n'"'"'"hmr: the upload to stage.test failed (exit 23); nothing started, the upload removed" && [[ $(grep -c "^hmr: " <<< "$out") -eq 1 ]]'

fresh
say status "$new_status"
echo 23 > "$answers/rsync.exit"
echo 255 > "$answers/rm.exit"
hmr start stage admin
expect "a failed removal is not called removed" eval 'failed_rc && called "rm -rf -- /srv/inst/runtime/temporary/hmr-uploads/[0-9a-f]\{16\}$" && [[ "$out" =~ ^"hmr: the upload to stage.test failed (exit 23); nothing started, the upload may remain at stage.test:/srv/inst/runtime/temporary/hmr-uploads/"[0-9a-f]{16}$ ]]'
expect "…starts nothing" not_called "^cli start"
expect "…and removes its own upload" called "rm -rf -- /srv/inst/runtime/temporary/hmr-uploads/[0-9a-f]\{16\}$"
expect "…writing no session file" test ! -e "$session"

fresh
say status "$new_status"
say start "vite-hmr start failed: cause" 1
hmr start stage admin
expect "a refused start fails with the cause" eval 'failed_rc && says "vite-hmr start failed: cause"'
expect "…in exactly one message" only "hmr: the start on stage.test failed (exit 1): vite-hmr start failed: cause"
expect "…leaving the upload to the worker and no session file" eval 'not_called "hmr-uploads/[0-9a-f]*$" && test ! -e "$session"'

fresh
say status $'vite-hmr: ready\nstarts: from uploaded sources'
hmr start stage admin
expect "an active session refuses the start before any upload" eval 'failed_rc && says "$hint" && not_called "^rsync"'
expect "…in exactly one message, the status in it" only "hmr: vite-hmr is already active on stage.test (nothing uploaded): $hint; its status: vite-hmr: ready; starts: from uploaded sources"

fresh
say status "" 255
hmr start stage admin
expect "an unreadable status refuses the start in exactly one message" eval 'failed_rc && only "hmr: the status of vite-hmr on stage.test could not be read (exit 255); nothing uploaded" && not_called "^rsync"'

for answer in "255|hmr: the connection to stage.test ended before the start answered (exit 255); it may still be starting there: run \`bash @boilerplate/tooling/cli.sh vite-hmr status\` in /srv/inst" \
    "1|hmr: the start on stage.test failed without an answer (exit 1)"
do
    fresh
    say status "$new_status"
    say start "" "${answer%%|*}"
    hmr start stage admin
    expect "a start that ends without an answer (exit ${answer%%|*}) fails in exactly one message" eval 'failed_rc && only "${answer#*|}" && test ! -e "$session"'
done
fresh
say status "$new_status"
say start "vite-hmr: something else"
hmr start stage admin
expect "an answer without the activation link fails in exactly one message" eval 'failed_rc && only "hmr: the start on stage.test answered without an activation link: vite-hmr: something else" && test ! -e "$session"'

echo "start, older framework:"
fresh
say status "$old_status"
say eval $'hmr-composition:application\n... DONE'
hmr start stage admin
expect "an application deployment is refused, nothing uploaded" eval 'failed_rc && says "cannot start from uploaded sources; deploy it first" && not_called "^rsync" && not_called "^cli start"'

fresh
say status "$old_status"
say eval "hmr-composition:framework-only and more"
hmr start stage admin
expect "an inexact answer is undetermined, nothing uploaded" eval 'failed_rc && says "could not be determined" && not_called "^rsync"'
say eval "hmr-composition:framework-only" 1
hmr start stage admin
expect "a failed question is undetermined, nothing uploaded" eval 'failed_rc && says "could not be determined" && not_called "^rsync"'

fresh
say status "$old_status"
say eval $'hmr-composition:framework-only\n... DONE'
say start "enable: $link"
record aaaaaaaaaaaaaaaa "$link" 2026 > "$answers/state"
hmr start stage admin
expect "a framework-only one starts as before" eval 'ok_rc && called "^rsync codepad@stage.test:/srv/inst/runtime/temporary/hmr/admin/src/$" && called "^cli start admin$" && not_called "hmr-uploads"'
expect "…says what the backend runs from, and the limit" eval 'says "backend runs from: the deployed tree (this deployment'"'"'s framework predates uploaded sources; it composes no application collection)" && says "Remedy: deploy the framework"'
expect "…asks status again directly before the sync" eval '[[ $(count "^cli status") -eq 2 ]] && before "^cli eval" "^rsync" && [[ $(grep -n "^cli status" "$calls" | tail -1 | cut -d: -f1) -gt $(at "^cli eval") ]]'
expect "…records the session its own link names" eval 'grep -qx "SESSION_ID=aaaaaaaaaaaaaaaa" "$session" && grep -qx "STARTED_AT=2026" "$session"'
expect "…and does not store the link" eval '! grep -q "token=t1" "$session"'
again status "vite-hmr: ready"
hmr start stage admin
expect "no sync when it is no longer stopped" eval 'failed_rc && says "became active" && not_called "^rsync"'
expect "…in exactly one message" only "hmr: vite-hmr became active on stage.test meanwhile (nothing uploaded): $hint; its status: vite-hmr: ready"
rm -f "$answers/status.2"
record bbbbbbbbbbbbbbbb "https://x.test:8443/__vite_hmr/enable?token=t2" 2027 > "$answers/state"
hmr start stage admin
expect "another start's record gives no identity" eval 'ok_rc && grep -qx "SESSION_ID='"''"'" "$session"'
hmr apply
expect "…so an apply is refused locally" eval 'failed_rc && says "does not name its session" && not_called "^cli"'

echo "apply:"
fresh
bound aaaaaaaaaaaaaaaa 0
say apply "generation 1 activated"
hmr apply --rebuild
expect "every command names the session" eval 'ok_rc && called "^cli hold [^ ]* aaaaaaaaaaaaaaaa$" && called "^cli apply [^ ]* aaaaaaaaaaaaaaaa$" && called "^cli rebuild aaaaaaaaaaaaaaaa$"'
expect "everything is uploaded below the session's base" eval '[[ $(count "^rsync codepad@stage.test:/srv/inst/base/") -eq 3 && $(count "^rsync") -eq 3 ]]'
expect "the hold comes before the first transfer" before "^cli hold" "^rsync"

fresh
mkdir -p "$(dirname "$session")"
printf 'ENV_NAME=stage\nHOST=stage.test\nPROJECT=/srv/inst\nBUILDNAME=admin\n' > "$session"
hmr apply
expect "a session file without an identity is refused locally" eval 'failed_rc && says "does not name its session" && not_called "^cli" && not_called "^rsync"'

fresh
bound aaaaaaaaaaaaaaaa 0
say hold "vite-hmr hold: session mismatch: x" 1
hmr apply --rebuild
expect "refused at the hold: says nothing was held, uploaded or reloaded" eval 'failed_rc && says "this checkout'"'"'s session has ended and another one runs, or none: nothing was held, uploaded or reloaded; $hint"'
expect "…and nothing was" eval 'not_called "^rsync" && not_called "^cli rebuild" && not_called "^cli apply"'
say hold "vite-hmr hold: apply x is in flight" 1
hmr apply
expect "another refused hold keeps its own message" eval 'failed_rc && says "another apply is in flight in this session" && not_called "^rsync" && says_not "has ended"'

fresh
bound aaaaaaaaaaaaaaaa 0
say apply "apply x refused: session mismatch: y" 1
hmr apply
expect "refused at the apply: says where the upload is and what the running session did not get" eval 'failed_rc && says "its hold ended with it; the upload went only to /srv/inst/base, which no session reads" && says "got no hold, file, handler or reload; $hint"'
expect "…every transfer stayed below the base, no release or rebuild followed" eval '[[ $(count "^rsync codepad@stage.test:/srv/inst/base/") -eq $(count "^rsync") ]] && not_called "^cli release" && not_called "^cli rebuild"'
say rebuild "vite-hmr rebuild: session mismatch: y" 1
hmr apply --rebuild
expect "both refused: one message, the apply's first" eval 'failed_rc && says "got no hold, file, handler or reload; the rebuild was refused too; $hint" && called "^cli rebuild"'
say apply "generation 1 activated" 0
hmr apply --rebuild
expect "the rebuild refused after a commit: says no reload was sent" eval 'failed_rc && says "the apply committed in this checkout'"'"'s session, which ended before the rebuild; no reload was sent to the running session; $hint"'

fresh
bound aaaaaaaaaaaaaaaa 0
say apply "rejected by the backend; generation 1 stays active" 1
hmr apply --rebuild
expect "an own rejected apply still rebuilds" eval 'failed_rc && called "^cli rebuild aaaaaaaaaaaaaaaa$" && says "apply did not commit (see above); the frontend sync stands" && says_not "$hint"'
say rebuild "vite-hmr rebuild: failed" 1
hmr apply --rebuild
expect "…and a failed rebuild is reported after it" says "the frontend sync stands; the rebuild failed (see above)"

fresh
bound aaaaaaaaaaaaaaaa 0
say apply "apply x: outcome not confirmed (RPC_TIMEOUT no answer); it may still commit" 1
hmr apply
expect "no session answering: not confirmed, and where the upload is" eval 'failed_rc && says "the apply is not confirmed (see above); the upload is in /srv/inst/base" && says_not "its hold ended with it"'

fresh
bound aaaaaaaaaaaaaaaa 0
echo 23 > "$answers/rsync.exit"
hmr apply
expect "a failed transfer releases the hold, in the session's name" eval 'failed_rc && called "^cli release [^ ]* aaaaaaaaaaaaaaaa$" && not_called "^cli apply"'

echo "apply, older framework-only deployment (the comparison only):"
fresh
bound aaaaaaaaaaaaaaaa 1
record aaaaaaaaaaaaaaaa "$link" 2026 > "$answers/state"
say apply "generation 1 activated"
hmr apply --rebuild
expect "matching: applies and rebuilds, naming no session" eval 'ok_rc && called "^cli hold [^ ]*$" && called "^cli apply [^ ]*$" && called "^cli rebuild *$"'
record bbbbbbbbbbbbbbbb "$link" 2026 > "$answers/state.2"
hmr apply --rebuild
expect "differing before the rebuild: no rebuild is sent, the commit is told" eval 'failed_rc && not_called "^cli rebuild" && says "the apply committed; this checkout'"'"'s session has ended since: no rebuild was sent; $hint"'
rm -f "$answers/state.2"
record aaaaaaaaaaaaaaaa "$link" 2027 > "$answers/state"
hmr apply
expect "a later start under the same id differs: no hold, no transfer" eval 'failed_rc && says "nothing was held, uploaded or reloaded" && not_called "^cli hold" && not_called "^rsync"'
rm -f "$answers/state"
hmr apply
expect "an unreadable record: no hold, no transfer" eval 'failed_rc && says "nothing was held, uploaded or reloaded" && not_called "^cli hold" && not_called "^rsync"'

[[ $failed -eq 0 ]] || exit 1
echo "hmr-start checks passed"
