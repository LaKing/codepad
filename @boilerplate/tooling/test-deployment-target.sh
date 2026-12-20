#!/bin/bash
## Offline regression of the deploy scripts' target: which host and root deploy-release.sh, quick-deploy.sh,
## rollback-release.sh and hmr.sh use (deployment-target.sh), and the unit mode that decides the production steps
## (bp_service_gate). A full release on a host without a complete cold backup is refused before the stop. A quick deploy
## promotes its receipt only after restart and readiness, and records a failed activation instead (lane activation).
## Lane plan runs the real quick-plan.mjs and reload planner on a fixture collection: the plan comes before the first
## mutation, is stored beside the receipt under the host lock, its last line decides what restarts (nothing, reload.sh
## --waves, or ./restart.sh for every doubt), a failure in it never stops the deploy, and --plan writes nothing. Lane restart has the branches on the same fixture.
## The contract gate (contract-plan.mjs gate) is the one blocking step: a refusal or a gate that did not run stops the
## deploy before the upload. A changed database definition makes the gate read the live formats once (one read-only
## ssh call) and decide again: a blocking format change or unreadable formats stop the deploy, the migration path first.
##   bash @boilerplate/tooling/test-deployment-target.sh <scratch-dir> [--controls]
## The unchanged scripts run from a scratch application; ssh is a stub that maps the declared root to a scratch tree and
## runs the real remote bodies there, rsync is the real one over that stub, and systemctl, node, runuser and sleep are
## stubs, so no host, unit or application is reachable. Every call's user, host and root is compared, and the order of
## calls. Lanes run in parallel; a lane that ends early, a missing log or a wrong case count fails.
## --controls also breaks one line at a time in a copy and requires the named rows to fail (slow, not in the selftest);
## each control's output stays under <scratch-dir>/controls.
## Prints `deployment target checks passed`. Driven by operator-script-check.sh, as codepad (the scripts refuse others).
set -uo pipefail
TOOLING=${TOOLING:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)}
scratch=${1:?usage: test-deployment-target.sh <scratch-dir> [--controls]}
mkdir -p "$scratch" && scratch=$(cd "$scratch" && pwd) || exit 1
[[ $(id -un) = codepad ]] || { echo "run as codepad: the deploy scripts refuse any other user"; exit 1; }
LIVE=$PATH
REALNODE=$(command -v node)
REALTIMEOUT=$(command -v timeout)

setup()
{
    P=$scratch/$1
    chmod -R u+w "$P" 2> /dev/null
    rm -rf "${P:?}"
    T=$P/app/@boilerplate/tooling
    I=$P/cand/image/@boilerplate/tooling
    mkdir -p "$P/bin" "$P/rbin" "$P/home/.nvm" "$T" "$I"
    cp "$TOOLING"/{deploy-output,deploy-release,quick-deploy,quick-plan,rollback-release,hmr,deployment-target,service-control-sync}.sh "$T/"
    echo '{}' > "$P/cand/receipt.json"
    H=$(sha256sum "$P/cand/receipt.json" | cut -d' ' -f1)
    cp "$TOOLING/release-roots.sh" "$I/"
    echo 'bp_stage_drain() { :; }; bp_stage_sync_same() { :; }; bp_stage_sync_clear() { :; }' > "$I/stage-deploy-guard.sh"
    echo 'bp_service_quiescent() { :; }' > "$I/verify-restart.sh"
    echo 'bp_service_reprovision() { :; }; bp_service_drift() { [[ -z ${DRIFT-} ]] || { echo unit; return 1; }; }' > "$I/service-control-sync.sh"
    for name in release-backup dependencies; do echo : > "$I/$name.sh"; done
    printf 'echo reload >> %s/log\necho "RELOAD $*"\n[[ ${RELOADRC-0} = 0 ]] || exit "$RELOADRC"\nbash @boilerplate/tooling/ready.sh --wait 60 || exit 1\n' "$P" > "$I/reload.sh"
    # GATED: readiness is reached only after the builder completed, as on a production deployment.
    # READYAFTER: the service is not ready until ./restart.sh ran.
    printf 'echo probe >> ready.calls\n[[ -z ${GATED-} || ${1-} != --wait ]] || grep -Fq "# builder [task] completed" project.log || exit 1\n[[ -z ${READYAFTER-} || -e new.log ]] || exit 1\nexit ${READYRC-0}\n' > "$I/ready.sh"
    printf 'echo "pre-deploy check refused" >&2\nexit 76\n' > "$I/pre-deploy-76.sh"
    echo 0 > "$P/cand/image/@boilerplate/node-version"
    # The CLI answers the format projection (format-evidence.mjs) with FORMATSFILE when a case sets it, and with the registry otherwise.
    printf '[[ ${1-} != eval || ${2-} != *collectLive* || -z ${FORMATSFILE-} ]] || { cat "$FORMATSFILE"; exit 0; }\n' > "$I/cli.sh"
    printf '[[ ${1-} != eval ]] || { cat %s/registry.json 2> /dev/null; exit 0; }\necho manual >> %s/log\n' "$P" "$P" >> "$I/cli.sh"
    echo "nvm() { echo $P/rbin/node; }" > "$P/home/.nvm/nvm.sh"
    cat > "$P/rbin/systemctl" <<EOF
#!/bin/bash
case "\$*" in
    "show project.service -p WorkingDirectory -p Environment")
        [[ -z \${UNITFAIL-} ]] || exit 1
        [[ -z \${RAW+x} ]] || { printf '%b' "\$RAW"; exit 0; }
        printf 'Environment=%s\nWorkingDirectory=%s\n' "\${UNIT-NODE_BIN=/n NODE_ENV=development}" "\${UNITROOT-\$ROOTDIR}" ;;
    *" User "*) echo codepad ;;
    stop*) echo "\$1" >> $P/log ;;
    start*) echo "\$1" >> $P/log; touch new.log; ln -sfn new.log project.log ;;
    is-active*) [[ -z \${DEAD-} ]] ;;
esac
EOF
    printf '#!/bin/bash\nshift 3\nexec "$@"\n' > "$P/rbin/runuser"
    printf '#!/bin/bash\necho wait >> %s\necho "# builder [task] completed" >> project.log\n' "$P/log" > "$P/rbin/sleep"
    cat > "$P/bin/ssh" <<EOF
#!/bin/bash
who=
while [[ \$1 = -* ]]; do [[ \$1 != -l ]] || who=\$2; shift 2; done
[[ \$1 = *@* ]] && who=\${1%%@*}
host=\${1#*@}
shift
line="\$*"
case "\$line" in
    "bash -s -- "*) body=\$(cat); eval "set -- \$line"; shift 3; path=\$1; kind=gate; [[ \$body != *flock* ]] || kind=body; [[ \$body != *bp_format_evidence* ]] || kind=formats; [[ \$body != *bp_quick_evidence* ]] || kind=evidence ;;
    "test -e "*|"mkdir -p "*|"cat '"*) kind=\${line%% *}; path=\$(cut -d"'" -f2 <<< "\$line") ;;
    "rsync --server"*) kind=rsync; path=\${*: -1} ;;
    "cd "*vite-hmr*) kind=hmr; path=\$(cut -d' ' -f2 <<< "\$line") ;;
    *) echo "UNKNOWN \$line" >> $P/log; exit 99 ;;
esac
echo "\$kind" >> $P/log
echo "\$kind \$who@\$host \${path%%/runtime/releases*}" >> $P/hosts
[[ \${SSHFAIL-} != "\$kind" ]] || exit 255
[[ \$kind != hmr ]] || { echo "vite-hmr: active"; exit 0; }
[[ "\$line" = *"\$XROOT"* ]] || { echo OUTSIDE >> $P/log; exit 99; }
export PATH=$P/rbin:/usr/bin:/bin HOME=$P/home ROOTDIR=\$XROOT
if [[ \$kind = gate ]]; then bash -c "\$body" bash "\$@"; exit; fi
if [[ \$kind = evidence || \$kind = formats ]]; then bash -c "\$body" bash "\${@//"\$XROOT"/$P/remote}"; exit; fi
if [[ \$kind = body ]]
then
    printf '%s\n' "\$@" > $P/args
    [[ -z \${RE-} ]] || export "\$RE"
    [[ -z \${ATBODY-} ]] || rm -rf "$P/remote/runtime/releases/\$ATBODY"
    # ATRECORD: another deploy's failed activation, a pending copy or a new receipt lands between the plan and the lock.
    case \${ATRECORD-} in
        failed) printf '{}\\nstatus=restart:3 candidate=other\\n' > "$P/remote/runtime/releases/activation-failed.json" ;;
        pending) echo '{"pending":1}' > "$P/remote/runtime/releases/activation-pending.json" ;;
        receipt) echo '{"swapped":1}' > "$P/remote/runtime/releases/current-receipt.json" ;;
        gone) rm -f "$P/remote/runtime/releases/current-receipt.json" ;;
    esac
    export ROOTDIR=$P/remote
    bash -c "\${body//\/run\/lock\/boilerplate-release.lock/$P/host.lock}" bash "\${@//"\$XROOT"/$P/remote}"
    exit
fi
bash -c "\${line//"\$XROOT"/$P/remote}"
EOF
    cat > "$P/bin/node" <<EOF
#!/bin/bash
verb=\$2
# Lane plan: the real quick-plan.mjs, after noting whether a local mutation came first.
if [[ \$verb = *quick-plan.mjs ]]
then
    [[ ! -e $P/app/runtime ]] || echo PLAN-AFTER-MUTATION >> $P/log
    [[ -z \${QPFAIL-} ]] || exit "\$QPFAIL"
    [[ -z \${QPHANG-} ]] || exec $REALNODE -e 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)'
    exec $REALNODE "\$1" $TOOLING/quick-plan.mjs "\${@:3}"
fi
# The format projection is printed by the real tooling, so the CLI stub can recognise it.
[[ \$1 != *format-evidence.mjs ]] || exec $REALNODE $TOOLING/format-evidence.mjs "\${@:2}"
# The contract gate: passes unless a case asks. CONTRACTREFUSE runs the real gate on the image with a caller that has no
# handler, without --candidate, so the gate inventories the image itself; GATEFAIL is a gate that could not run, GATEHANG
# one that ignores SIGTERM until the timeout kills it. FORMATREAL runs the real gate (and its --formats run) on the image,
# with a basedata definition whose field code is a Number (=1) or with no definition (=plain).
if [[ \$verb = *contract-plan.mjs ]]
then
    [[ -z \${CONTRACTREFUSE-}\${GATEFAIL-}\${GATEHANG-}\${FORMATREAL-} ]] || echo contract >> $P/log
    if [[ -n \${FORMATREAL-} ]]
    then
        if [[ \$FORMATREAL = 1 ]]
        then
            mkdir -p "\$5/fx-modules/alpha/patterns" "\$5/fx-modules/alpha/basedata"
            echo 'export default function () { return {}; }' > "\$5/fx-modules/alpha/patterns/basedata.mjs"
            echo 'export default function () { return { format: { code: { type: "Number" } } }; }' > "\$5/fx-modules/alpha/basedata/things.mjs"
        fi
        exec $REALNODE "\$1" $TOOLING/contract-plan.mjs gate --image "\$5" --deployed "\$9" "\${@:10}"
    fi
    [[ -z \${GATEFAIL-} ]] || { echo 'contract-plan: injected' >&2; exit 2; }
    [[ -z \${GATEHANG-} ]] || exec $REALNODE -e 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)'
    [[ -n \${CONTRACTREFUSE-} ]] || exit 0
    mkdir -p "\$5/fx-modules/beta/run@servers"
    printf 'export default function () {\n    return this.ingress(ß.module.alpha).rpc.lookup.worker();\n}\n' > "\$5/fx-modules/beta/run@servers/ask.mjs"
    exec $REALNODE "\$1" $TOOLING/contract-plan.mjs gate --image "\$5" --deployed "\$9"
fi
[[ \$verb != describe || -n \${NODESCRIBE-} || ! -e $P/plan-receipt.json ]] || { cat $P/plan-receipt.json; exit 0; }
[[ \$verb != quick-blockers ]] || { [[ -e \$4 ]] && echo receipt >> $P/log || echo noreceipt >> $P/log; [[ -z \${BLOCK-} ]] || echo package.json; }
[[ \$verb != changed-count ]] || echo \${CHANGEDCOUNT-1}
[[ \$verb != prepare ]] || { while [[ \$1 != --output ]]; do shift; done; cp -a $P/cand "\$2"; [[ -z \${CANDSKEW-} ]] || echo '{"skew":1}' > "\$2/receipt.json"; }
[[ \$verb != verify-deployed || -z \${VERIFYFAIL-} ]] || exit 1
[[ \$verb != verify-current || -z \${HOSTDRIFT-} ]] || { echo 'release-image: Deployed content mismatch: fx-modules/alpha/hand.mjs' >&2; exit 1; }
# As release-quick.mjs quickAdopt: a receipt that is gone under the lock is refused before the sync.
[[ \$verb != quick-adopt || \${ATRECORD-} != gone ]] || { echo 'release-image: no deployed receipt to compare with' >&2; exit 1; }
[[ \$verb != pre-deploy-check || -z \${PREDEPLOY-} ]] || echo @boilerplate/tooling/pre-deploy-76.sh
EOF
    cp "$P/bin/node" "$P/rbin/node"
    chmod +x "$P/bin"/* "$P/rbin"/*
    BAD=0
    # File names a glob in a unit's Environment or in a printed hint would match.
    touch "$P/app/NODE_ENV=development" "$P/app/xy"
    good
}
good() { printf 'stage codepad@live.example.org /srv/app\n' > "$P/app/deployments.txt"; }
## What an earlier quick deploy, or another hand, left under the host's runtime/releases.
leftovers()
{
    local r=$P/remote/runtime/releases
    case ${PREPENDING-} in
        symlink) ln -s current-receipt.json "$r/activation-pending.json" ;;
        dir) mkdir "$r/activation-pending.json" ;;
        other) echo '{"other":1}' > "$r/activation-pending.json" ;;
        fifo) mkfifo "$r/activation-pending.json" ;;
        hardlink) ln "$r/current-receipt.json" "$r/activation-pending.json" ;;
        dangling) ln -s nowhere "$r/activation-pending.json" ;;
    esac
    [[ ${PRETMP-} != hardlink ]] || ln "$r/current-receipt.json" "$r/.activation-pending.tmp"
    case ${PREFAILED-} in
        dir) mkdir "$r/activation-failed.json" ;;
        file) printf '{}\nstatus=restart:3 candidate=%s\n' "$H" > "$r/activation-failed.json" ;;
        fifo) mkfifo "$r/activation-failed.json" ;;
        hardlink) ln "$r/current-receipt.json" "$r/activation-failed.json" ;;
        dangling) ln -s nowhere "$r/activation-failed.json" ;;
    esac
    local i
    for ((i = 1; i <= ${PREBACKUPS-0}; i++))
    do
        mkdir "$r/quick-2020010$i-000000-usable"
        echo '{}' > "$r/quick-2020010$i-000000-usable/previous-receipt.json"
    done
}
## The receipt files after a quick deploy, one word each: current, pending, failed, then the candidate's deployed mark.
state()
{
    local r=$P/remote/runtime/releases name f out=
    for name in current-receipt activation-pending activation-failed
    do
        f=$r/$name.json
        if [[ -L $f ]]; then out+=' link'
        elif [[ -d $f ]]; then out+=' dir'
        elif [[ -p $f ]]; then out+=' fifo'
        elif [[ ! -e $f ]]; then out+=' no'
        elif cmp -s "$f" "$P/cand/receipt.json"; then out+=' cand'
        elif cmp -s "$f" "$P/old"; then out+=' old'
        elif [[ $(head -n 1 "$f") = "$(head -n 1 "$P/cand/receipt.json")" && $(tail -n 1 "$f") = "status="*" candidate=$H" ]]; then out+=" cand+$(tail -n 1 "$f" | sed 's/^status=//; s/ candidate=.*//')"
        else out+=' other'; fi
    done
    if [[ -e $r/$H/deployed ]]; then echo "${out# } deployed"; else echo "${out# } -"; fi
}
once()
{
    chmod -R u+w "$P/remote" 2> /dev/null
    rm -rf "$P/remote" "$P/log" "$P/hosts" "$P/args" "$P/host.lock" "$P/app/runtime" "$P/timeouts"
    mkdir -p "$P/remote/runtime/releases/$H" "$P/remote/@boilerplate"
    rmdir "$P/remote/runtime/releases/$H"
    cp -a "$P/cand/image/@boilerplate/." "$P/remote/@boilerplate/"
    mkdir -p "$P/remote/runtime/releases/backup-previous"
    [[ -n ${NOBACKUP-} ]] || touch "$P/remote/runtime/releases/backup-previous/complete"
    echo old > "$P/remote/old.log"
    ln -s old.log "$P/remote/project.log"
    touch "$P/remote/NODE_ENV=development"
    # PENDING changes the pending receipt while the service restarts, as another hand on the host could.
    cat > "$P/remote/restart.sh" <<EOF
#!/bin/bash
echo restart >> $P/log
touch new.log
ln -sfn new.log project.log
cd runtime/releases
case \${PENDING-} in
    delete) rm -f activation-pending.json ;;
    other) echo '{"other":1}' > activation-pending.json ;;
    symlink) rm -f activation-pending.json; ln -s current-receipt.json activation-pending.json ;;
    hardlink) rm -f activation-pending.json; ln current-receipt.json activation-pending.json ;;
    candlink) mv activation-pending.json elsewhere.json; ln -s elsewhere.json activation-pending.json ;;
esac
exit \${RESTARTRC-0}
EOF
    chmod +x "$P/remote/restart.sh"
    [[ -z ${MARK-} ]] || { mkdir "$P/remote/runtime/releases/$H"; touch "$P/remote/runtime/releases/$H/deployed"; }
    # A quick deploy's previous receipt differs from the candidate's, so the state rows can tell them apart.
    old='{}'
    [[ $1 != quick ]] || old='{"old":1}'
    [[ -n ${NORECEIPT-} ]] || echo "$old" > "$P/remote/runtime/releases/current-receipt.json"
    [[ -z ${BASELINE-} ]] || cp "$BASELINE" "$P/remote/runtime/releases/current-receipt.json"
    if [[ -n ${BASIS-} ]]
    then
        previous=$P/remote/runtime/releases/$(sha256sum < "$BASELINE" | cut -c1-64)
        cp -a "$P/cand" "$previous"
        echo 1 > "$previous/image/@boilerplate/node-version"
        touch -r "$P/cand/image/@boilerplate/node-version" "$previous/image/@boilerplate/node-version"
    fi
    # OLDJOB: the host holds this text as the fixture's job.mjs. MANUALPID: the process of a running manual thread.
    [[ -z ${OLDJOB-} ]] || { mkdir -p "$P/remote/fx-modules/alpha/run@worker"; echo "$OLDJOB" > "$P/remote/fx-modules/alpha/run@worker/job.mjs"; }
    [[ -z ${MANUALPID-} ]] || { mkdir -p "$P/remote/threads/app.hmr/current"; echo "{\"pid\":$MANUALPID}" > "$P/remote/threads/app.hmr/current/process.json"; }
    [[ -z ${PRESTORED-} ]] || { mkdir -p "$P/remote/runtime/releases/$H"; echo earlier > "$P/remote/runtime/releases/$H/quick-plan.txt"; }
    echo "$old" > "$P/old"
    [[ -z ${BASELINE-} ]] || cp "$BASELINE" "$P/old"
    leftovers
    [[ -z ${READONLY-} ]] || chmod a-w "$P/remote/runtime/releases"
    [[ -n ${NOLOG-} ]] || { : > "$P/log"; : > "$P/hosts"; }
    export XROOT=${ROOT-/srv/app}
    [[ -z ${SNAP-} ]] || snapshot > "$P/snap.before"
    case "$1" in
        full) OUT=$(PATH=$P/bin:$LIVE bash "${ENTRY-$T/deploy-release.sh}" "$P/app" "${WANT-stage}" --candidate "$P/cand" --receipt-sha256 "$H" ${OPTION-} 2>&1) ;;
        # LIMIT bounds a run that could block; timeout signals its whole process group, so no blocked reader outlives it.
        quick) OUT=$(PATH=$P/bin:$LIVE ${LIMIT:+timeout -s KILL "$LIMIT"} bash "${ENTRY-$T/quick-deploy.sh}" "$P/app" "${WANT-stage}" ${QARGS-} ${PLANONLY:+--plan} ${VERBOSE:+--verbose} 2>&1) ;;
        hmr) OUT=$(cd "${AT-$P/app}" && PATH=$P/bin:$LIVE HMR_SOURCE=$P/app bash "${ENTRY-$T/hmr.sh}" start "${WANT-stage}" admin 2>&1) ;;
        rollback) OUT=$(PATH=$P/bin:$LIVE bash "${ENTRY-$T/rollback-release.sh}" "$P/app" "${WANT-stage}" "${BACKUP-$XROOT/runtime/releases/backup-previous}" ${OPTION-} 2>&1) ;;
    esac
    RC=$?
}
## Every call must use the declared host and root, and the user the flow uses for it.
destinations()
{
    local kind at root user
    [[ -e $P/hosts && -e $P/log ]] || { echo "NO LOG"; return; }
    while read -r kind at root
    do
        user=codepad
        [[ $1 = quick || $kind != body ]] || user=root
        [[ $at = "$user@${XHOST-live.example.org}" && $root = "${ROOT-/srv/app}" ]] || { echo "DEST $kind $at $root"; return; }
    done < "$P/hosts"
    echo dest
}
## The generic full-release command of a refusal, as a shell reads it: exactly four words, the last the deployment name.
hint_words()
{
    local cmd
    cmd=$(sed -n -e 's/.*full release: //p' -e 's/.*full release (\(.*\)), which.*/\1/p' <<< "$OUT" | head -n 1)
    cd "$P/app" && eval "set -- $cmd" 2> /dev/null
    [[ $# -eq 4 && "$1 $2 $3" = 'bash @boilerplate/tooling/deploy-release.sh .' && $4 = "$WANT" ]] || echo "HINT <$cmd> reads as $# words: $*"
}
## expect <label> <script> <exit, or nonzero> <calls in order> <text in the output, | separated> [VAR=value...]
expect()
{
    local label=$1 s=$2 rc=$3 log=$4 text=$5 got
    shift 5
    got=$(
        [[ $# -eq 0 ]] || export "$@"
        once "$s"
        printf '%s\n' "$OUT" > "$P/out"
        seen=text
        while IFS= read -r -d '|' part; do [[ $OUT = *"$part"* ]] || seen="NOTEXT '$part' in: ${OUT: -300}"; done <<< "$text|"
        [[ ! -e $P/remote/runtime/releases/$H/unit-mode ]] || seen=UPLOADED-MODE-FILE
        [[ -z ${ARGS-} || "$(paste -sd' ' "$P/args")" = "$ARGS" ]] || seen="ARGS $(paste -sd' ' "$P/args")"
        [[ -z ${NOUPLOAD-} || ! -e $P/remote/runtime/releases/$H/receipt.json ]] || seen=UPLOADED
        [[ -z ${HINT-} ]] || seen=$(hint_words)$seen
        [[ $rc != nonzero || $RC -eq 0 ]] || RC=nonzero
        [[ -z ${LOGTEXT-} || $(cat "$P"/app/runtime/log/*.log | grep -cF -- "$LOGTEXT") -eq 1 ]] || seen="LOG without exactly one '$LOGTEXT'"
        [[ -z ${ARGC-} || $(wc -l < "$P/args") -eq $ARGC ]] || seen="ARGC $(wc -l < "$P/args")"
        [[ -z ${STATE-} || "$(state)" = "$STATE" ]] || seen="STATE $(state)"
        [[ -z ${LINES-} || $(grep -c '^Quick deploy' <<< "$OUT") -eq $LINES ]] || seen="LINES $(grep -c '^Quick deploy' <<< "$OUT")"
        echo "$RC|$([[ ! -e $P/log ]] || paste -sd, "$P/log")|$(destinations "$s")|$seen"
    )
    if [[ $got = "$rc|$log|dest|text" ]]; then echo "ok   $s: $label [$got]"; else echo "BAD  $s: $label: want $rc|$log got $got"; sed 's/^/    /' "$P/out"; BAD=$((BAD + 1)); fi
}
## The calls of a deployment that gets through, by script and mode.
through()
{
    local wait='' manual=''
    [[ $2 != production ]] || { wait=,wait; manual=,manual; }
    if [[ $1 = full ]]; then echo "gate,test,mkdir,rsync,body,stop,start$wait$manual"; else echo "gate,cat,receipt,mkdir,rsync,body,restart$wait"; fi
}
upto() { if [[ $1 = full ]]; then echo gate,test; else echo gate,cat,receipt; fi; }
DEV=development PROD='UNIT=NODE_BIN=/n NODE_ENV=production'

## Started through symlinks and from elsewhere, each script still finds the shared resolver.
lane_entries()
{
    local L=$P/links f
    mkdir -p "$L/far"
    for f in hmr deploy-release quick-deploy; do ln -sfn "$T/$f.sh" "$L/$f.sh"; ln -sfn "../app/@boilerplate/tooling/$f.sh" "$L/rel-$f.sh"; ln -sfn "../rel-$f.sh" "$L/far/chain-$f.sh"; done
    ln -sfn "$P/app/@boilerplate" "$L/@boilerplate"
    expect 'absolute symlink' hmr 1 hmr 'already active' "ENTRY=$L/hmr.sh"
    expect 'relative symlink' hmr 1 hmr 'already active' "ENTRY=$L/rel-hmr.sh"
    expect 'symlink chain' hmr 1 hmr 'already active' "ENTRY=$L/far/chain-hmr.sh"
    expect 'relative entry, other cwd' hmr 1 hmr 'already active' "AT=$L" ENTRY=far/chain-hmr.sh
    expect 'linked @boilerplate' hmr 1 hmr 'already active' "AT=$L" ENTRY=@boilerplate/tooling/hmr.sh
    expect 'symlink chain' full 0 "$(through full $DEV)" '' "ENTRY=$L/far/chain-deploy-release.sh"
    expect 'symlink chain' quick 0 "$(through quick $DEV)" '' "ENTRY=$L/far/chain-quick-deploy.sh"
}
## <deployments.txt row>|<name asked for>: one application's rows each.
ROWS=('stage codepad@live.example.org /srv/app|stage' 'mixed codepad@LiVe.Example.ORG /srv/Mixed.Root|mixed' 'mixed codepad@LiVe.Example.ORG /srv/Mixed.Root|LiVe'
    'alias Short-Alias /srv/alias|alias' 'preview codepad@preview.example.net /srv/preview.example.net|preview' 'stage codepad@devstage.example.org /srv/d|devstage')
lane_flow()
{
    local s want host root row
    for row in "${ROWS[@]}"
    do
        want=${row#*|}
        read -r _ host root <<< "${row%|*}"
        host=${host#codepad@}
        echo "${row%|*}" > "$P/app/deployments.txt"
        for s in full quick; do expect "$want -> $host" $s 0 "$(through $s $DEV)" "$host" "WANT=$want" "XHOST=$host" "ROOT=$root"; done
        expect "$want -> $host" hmr 1 hmr "already active on $host" "WANT=$want" "XHOST=$host" "ROOT=$root"
    done
    good
    for s in full quick; do expect 'production waits' $s 0 "$(through $s production)" '' "$PROD"; done
    for s in full quick; do expect 'production: readiness waits after the builder' $s 0 "$(through $s production)" '' "$PROD" GATED=1; done
    expect 'production: the service dies during the wait' full 1 gate,test,mkdir,rsync,body,stop,start 'Remote deployment failed' "$PROD" DEAD=1
    for s in stage live; do expect "--no-start on a production unit through $s" full 1 gate '--no-start is for development-mode' "$PROD" "WANT=$s" OPTION=--no-start; done
    for s in stage live; do for k in full quick; do expect "both names of one production unit: $s" $k 0 "$(through $k production)" '' "$PROD" "WANT=$s"; done; done
    ## The name says nothing about the manual: a deployment called devstage on a production unit builds it.
    echo 'devstage codepad@live.example.org /srv/app' > "$P/app/deployments.txt"
    expect 'a deployment called devstage on a production unit' full 0 "$(through full production)" 'manual=built' "$PROD" WANT=devstage
    good
    expect '--no-start on a development unit' full 0 gate,test,mkdir,rsync,body,stop 'start=0' OPTION=--no-start
    expect 'arguments, development' full 0 "$(through full $DEV)" 'manual=skipped' "ARGS=/srv/app /srv/app/runtime/releases/$H $H 1 1 2 - 0 0 development" ARGC=10
    expect 'arguments, production' full 0 "$(through full production)" 'manual=built' "ARGS=/srv/app /srv/app/runtime/releases/$H $H 1 1 2 - 0 1 production" ARGC=10 "$PROD"
    expect 'arguments, production' quick 0 "$(through quick production)" '' "ARGS=/srv/app /srv/app/runtime/releases/$H $H production bash @boilerplate/tooling/deploy-release.sh . stage" ARGC=5 "$PROD"
    expect 'hint of a blocked quick deploy' quick 1 "$(upto quick)" 'full release: bash @boilerplate/tooling/deploy-release.sh . stage' BLOCK=1
    expect 'hint of a drifted unit' quick 1 gate,cat,receipt,mkdir,rsync,body 'full release (bash @boilerplate/tooling/deploy-release.sh . stage)' DRIFT=1
    for want in 'preview;blue' 'a$(id)b' "it's" 'x*' 'a&b'
    do
        echo "$want codepad@live.example.org /srv/app" > "$P/app/deployments.txt"
        expect "hint names <$want>, blocked" quick 1 "$(upto quick)" '' HINT=1 BLOCK=1 "WANT=$want"
        expect "hint names <$want>, drifted" quick 1 gate,cat,receipt,mkdir,rsync,body '' HINT=1 DRIFT=1 "WANT=$want"
    done
    good
    lane_entries
    touch "$P/app/deploy-live.example.org.sh"
    expect 'hint of a blocked quick deploy, own wrapper' quick 1 "$(upto quick)" 'full release: ./deploy-live.example.org.sh' BLOCK=1
    expect 'hint names explicit normal mode for an automatic wrapper' quick 1 "$(upto quick)" './deploy-live.example.org.sh normal' BP_INSTALL_MODE=normal BLOCK=1
    expect 'hint of a drifted unit, own wrapper' quick 1 gate,cat,receipt,mkdir,rsync,body 'full release (./deploy-live.example.org.sh)' DRIFT=1
    expect 'marker present' full 1 gate,test 'already deployed' MARK=1
    expect 'no complete cold backup: refused before the stop' full 1 gate,test,mkdir,rsync,body 'no complete cold backup: the last match of |/runtime/releases/backup-*/complete is no regular file, or nothing matches; the candidate is uploaded, the service was not stopped' NOBACKUP=1
    expect 'marker read ssh 255 goes on' full 0 "$(through full $DEV)" '' SSHFAIL=test
    expect 'receipt absent goes on (the body then keeps it as the previous one and fails)' quick 1 gate,cat,noreceipt,mkdir,rsync,body 'Remote quick deploy failed' NORECEIPT=1
    expect 'receipt read ssh 255 goes on' quick 0 gate,cat,noreceipt,mkdir,rsync,body,restart '' SSHFAIL=cat
    for s in full quick
    do
        expect 'mkdir ssh 255' $s 255 "$(upto $s),mkdir" 'exit 255' SSHFAIL=mkdir
        expect 'mkdir own failure' $s 1 "$(upto $s),mkdir" 'exit 1' READONLY=1
        # rsync answers its own 12 or ssh's 255 for the same failed connection, by timing.
        expect 'rsync fails' $s nonzero "$(upto $s),mkdir,rsync" 'failed at line' SSHFAIL=rsync NOUPLOAD=1
        expect 'body ssh 255 (after the upload)' $s 255 "$(upto $s),mkdir,rsync,body" 'exit 255' SSHFAIL=body
        expect 'preflight ssh 255' $s 255 gate 'exit 255' SSHFAIL=gate
        expect 'mode changed before the re-check' $s 1 "$(upto $s),mkdir,rsync,body" "changed from 'development' to 'production'" RE=UNIT=NODE_ENV=production
        expect 'root changed before the re-check' $s 1 "$(upto $s),mkdir,rsync,body" 'runs in' RE=UNITROOT=/srv/o
        expect 'query fails at the re-check' $s 1 "$(upto $s),mkdir,rsync,body" 'is unreadable' RE=UNITFAIL=1
        expect 'other root at the preflight' $s 1 gate 'runs in' UNITROOT=/srv/o
        expect 'query fails at the preflight' $s 1 gate 'is unreadable' UNITFAIL=1
    done
}
lane_forms()
{
    local s f e='Environment=NODE_ENV=development\n' d='WorkingDirectory=/srv/app\n'
    for f in 'NODE_BIN=/n' '' 'NODE_ENV=' 'NODE_ENV=Production' 'NODE_ENV=staging' 'NODE_ENV=production NODE_ENV=production' 'NODE_ENV=production NODE_ENV=development' \
        'NODE_ENV=development  NODE_BIN=/n' 'D="x NODE_ENV=development y"' '"NODE_ENV=development"' 'NODE_ENV=develop\x6dent' 'NODE_ENV=dev*' 'NODE_ENV=developmen?' 'NODE_ENV=*' 'NODE_ENV=[d]evelopment' \
        'NODE_ENV=[!x]evelopment' 'NODE_ENV=[a-z]evelopment' 'NODE_[E]NV=development' '[N]ODE_ENV=development' 'NODE_ENV=development x' \
        ' NODE_ENV=development' 'NODE_ENV=development ' 'node_env=development' 'XNODE_ENV=development' $'NODE_ENV=development\tA=b' 'NODE_ENV=production,development' "A='b' NODE_ENV=development"
    do
        for s in full quick
        do
            expect "preflight <$f>" $s 1 gate 'of project.service is' "UNIT=$f"
            expect "re-check <$f>" $s 1 "$(upto $s),mkdir,rsync,body" 'is not the one' "RE=UNIT=$f"
        done
    done
    for f in "$e" "$d" "$e$e$d" "$e$d$d" "$e${d}X=1\n" "$e\n$d" ''
    do
        for s in full quick; do expect "preflight answer <$f>" $s 1 gate 'unexpected form' "RAW=$f"; done
    done
}
refused()
{
    local s
    if [[ $2 = none ]]; then rm -f "$P/app/deployments.txt"; else printf "$2" > "$P/app/deployments.txt"; fi
    for s in full quick rollback; do expect "$1" $s 1 '' "'stage'|$P/app/deployments.txt"; done
}
## The rollback's remote part fails at its root check under the stub ssh: reaching it with the right target is the point.
accepted()
{
    local s
    printf "$2" > "$P/app/deployments.txt"
    for s in full quick; do expect "$1" $s 1 gate 'is unreadable' "XHOST=${3-live.example.org}" UNITFAIL=1; done
    expect "$1" rollback 1 body 'Rollback failed' "XHOST=${3-live.example.org}"
}
## rollback-release.sh: root@<declared host>, and the resolved root and the backup as the remote part's arguments.
lane_rollback()
{
    local want host root row b
    for row in "${ROWS[@]}"
    do
        want=${row#*|}
        read -r _ host root <<< "${row%|*}"
        host=${host#codepad@}
        echo "${row%|*}" > "$P/app/deployments.txt"
        expect "$want -> $host" rollback 1 body 'Rollback failed' "WANT=$want" "XHOST=$host" "ROOT=$root" "ARGS=$root $root/runtime/releases/backup-previous" ARGC=2
    done
    good
    expect '--destroy-instances' rollback 1 body 'Rollback failed' 'ARGS=/srv/app /srv/app/runtime/releases/backup-previous --destroy-instances' ARGC=3 OPTION=--destroy-instances
    expect 'unknown option' rollback 1 '' 'usage: rollback-release.sh' OPTION=--force
    ## Any backup path reaches the remote part as one word, unexpanded: judging it is the remote checks' job, as before.
    for b in '/srv/app/runtime/releases/backup-before deploy' '/srv/app/runtime/releases/backup-$(id)' "/srv/app/runtime/releases/backup-'x'" '/srv/app/runtime/releases/backup-a;b *' \
        runtime/releases/backup-x ''
    do
        expect "backup path <$b>" rollback 1 body 'Rollback failed' "BACKUP=$b" "ARGS=/srv/app $b" ARGC=2
    done
    expect 'spaced backup path, --destroy-instances' rollback 1 body 'Rollback failed' 'BACKUP=/srv/app/runtime/releases/backup-x y' \
        'ARGS=/srv/app /srv/app/runtime/releases/backup-x y --destroy-instances' ARGC=3 OPTION=--destroy-instances
}
## quick-deploy.sh keeps copied and activated apart: the candidate receipt is pending after the verified sync, becomes
## current-receipt.json only after restart, readiness and the builder, and becomes the failed record (status appended) on
## a failure. A symlink or hard link never lets a write or a rename reach the activated receipt.
lane_activation()
{
    local q=gate,cat,receipt,mkdir,rsync,body r=gate,cat,receipt,mkdir,rsync,body,restart c="copied receipt is runtime/releases/$H/receipt.json"
    expect 'activated: the receipt is promoted' quick 0 $r '' 'STATE=cand no no deployed'
    expect 'activated in production, after the builder' quick 0 $r,wait '' "$PROD" 'STATE=cand no no deployed'
    expect 'restart fails' quick 75 $r 'activation failed (restart exit 3)|kept in runtime/releases/activation-failed.json' RESTARTRC=3 'STATE=old no cand+restart:3 -' 'LOGTEXT=activation failed (restart exit 3)'
    expect 'readiness fails' quick 75 $r 'activation failed (ready exit 4)' READYRC=4 'STATE=old no cand+ready:4 -'
    expect 'pending replaced during the restart' quick 75 $r "not this attempt's|$c" PENDING=other 'STATE=old other no -'
    expect 'pending replaced, then the restart fails' quick 75 $r "not this attempt's|$c" PENDING=other RESTARTRC=42 'STATE=old other no -'
    expect 'pending removed during the restart' quick 75 $r "missing, not a single-link regular file|$c" PENDING=delete 'STATE=old no no -'
    expect 'pending made a symlink to current, restart fails' quick 75 $r 'left as it is' PENDING=symlink RESTARTRC=3 'STATE=old link no -'
    expect 'pending made a hard link to current, restart fails' quick 75 $r 'left as it is' PENDING=hardlink RESTARTRC=3 'STATE=old old no -'
    expect 'pending made a symlink to the candidate bytes at promotion' quick 75 $r "$c" PENDING=candlink 'STATE=old link no -'
    expect 'temp name a hard link to current, restart fails' quick 75 $r 'activation failed (restart exit 3)' PRETMP=hardlink RESTARTRC=3 'STATE=old no cand+restart:3 -'
    ## A leftover refusal is the host's one line: LINES counts the "Quick deploy" lines of the whole output.
    expect 'leftover pending symlink: refused before the sync' quick 1 $q 'nothing was synced' PREPENDING=symlink LINES=1 'STATE=old link no -'
    expect 'leftover pending directory: refused before the sync' quick 1 $q 'nothing was synced' PREPENDING=dir LINES=1 'STATE=old dir no -'
    expect 'leftover pending hard link to current: refused before the sync' quick 1 $q 'nothing was synced' PREPENDING=hardlink LINES=1 'STATE=old old no -'
    expect 'failed record a hard link to current: refused before the sync' quick 1 $q 'nothing was synced' PREFAILED=hardlink LINES=1 'STATE=old no old -'
    expect 'sync not verified: nothing pending' quick 1 $q 'Remote quick deploy failed' VERIFYFAIL=1 'STATE=old no no -'
    expect 'failed record is a directory: refused before the sync' quick 1 $q 'nothing was synced' PREFAILED=dir LINES=1 'STATE=old no dir -'
    expect 'leftover failed record reported and replaced' quick 75 $r 'did not activate it (status=restart:3|activation failed (restart exit 5)' PREFAILED=file RESTARTRC=5 'STATE=old no cand+restart:5 -'
    expect 'leftover pending reported and replaced' quick 0 $r 'left runtime/releases/activation-pending.json' PREPENDING=other 'STATE=cand no no deployed'
    expect 'identical retry after a failed activation' quick 0 gate,cat,receipt,test,mkdir,rsync,body,restart 'did not activate: deploying again|did not activate it (status=restart:3' \
        CHANGEDCOUNT=0 PREFAILED=file 'STATE=cand no no deployed'
    expect 'identical receipt, nothing left: refused' quick 1 gate,cat,receipt,test 'nothing changed' CHANGEDCOUNT=0 'STATE=old no no -'
    ## The local decision is read before the lock: under it, the leftover must still be there and be a regular file.
    expect 'identical receipt, leftover gone before the lock: no restart' quick 1 gate,cat,receipt,test,mkdir,rsync,body 'no failed activation is left to retry' \
        CHANGEDCOUNT=0 PREFAILED=file ATBODY=activation-failed.json LINES=1 'STATE=old no no -'
    expect 'identical receipt, directory leftover: no restart' quick 1 gate,cat,receipt,test,mkdir,rsync,body 'nothing was synced' CHANGEDCOUNT=0 PREFAILED=dir LINES=1 'STATE=old no dir -'
    expect 'retry upload keeps an earlier deployed marker' quick 255 gate,cat,receipt,test,mkdir,rsync,body 'exit 255' CHANGEDCOUNT=0 PREFAILED=file MARK=1 SSHFAIL=body \
        'STATE=old no cand+restart:3 deployed'
    ## A FIFO with no writer is refused by its type, never opened: a read would block until LIMIT kills the run (exit 137).
    expect 'failed record is a FIFO: refused, not read' quick 1 $q 'nothing was synced' PREFAILED=fifo LIMIT=20 LINES=1 'STATE=old no fifo -'
    expect 'leftover pending is a FIFO: refused, not read' quick 1 $q 'nothing was synced' PREPENDING=fifo LIMIT=20 LINES=1 'STATE=old fifo no -'
    ## A dangling link is found by the advisory test too, so the host's refusal names it even when nothing changed.
    for k in failed pending
    do
        local st='old no link -'
        [[ $k = failed ]] || st='old link no -'
        expect "identical receipt, dangling $k record: refused by name" quick 1 gate,cat,receipt,test,mkdir,rsync,body "activation-$k.json is a symlink" \
            CHANGEDCOUNT=0 "PRE${k^^}=dangling" LINES=1 "STATE=$st"
    done
    ## A preDeployCheck's status is its own: 76 reaches the caller as 76, with the hook's line and the generic one.
    expect 'preDeployCheck exits 76: passed through' quick 76 $q 'pre-deploy check refused|Quick deploy failed on the host (exit 76)' PREDEPLOY=1 'STATE=old no no -'
    backups_kept
}
## Five usable backups, a refused attempt, then a deploy that gets through: the refused attempt leaves no quick-*
## directory, so retention (five newest) still keeps five usable ones. Prints "<rc> <quick-* count>" per run.
backups_kept()
{
    local r=$P/remote/runtime/releases got want='1 5|0 5 5'
    got=$(
        export PREBACKUPS=5 PREFAILED=dir
        once quick
        first="$RC $(find "$r" -maxdepth 1 -name 'quick-*' | wc -l)"
        rmdir "$r/activation-failed.json"
        # A second later, so the two attempts could not share one timestamped backup name.
        /usr/bin/sleep 1
        OUT=$(PATH=$P/bin:$LIVE bash "${ENTRY-$T/quick-deploy.sh}" "$P/app" stage 2>&1)
        echo "$first|$? $(find "$r" -maxdepth 1 -name 'quick-*' | wc -l) $(find "$r" -maxdepth 1 -name 'quick-*' -type d ! -empty | wc -l)"
    )
    if [[ $got = "$want" ]]; then echo "ok   quick: refused attempt keeps every usable backup [$got]"; else echo "BAD  quick: refused attempt keeps every usable backup: want $want got $got"; BAD=$((BAD + 1)); fi
}
lane_declarations()
{
    local ok='stage codepad@live.example.org /srv/app\n' fb='preview codepad@stage.example.org /srv/app\n'
    refused 'missing file' none
    refused 'empty file' ''
    refused 'missing target' 'other codepad@x.example.org /srv/x\n'
    refused 'bare name' 'stage\n'
    refused 'missing column' 'stage codepad@live.example.org\n'
    refused 'extra column' 'stage codepad@live.example.org /srv/app x\n'
    refused 'CR in name' 'sta\rge codepad@live.example.org /srv/app\n'
    refused 'CR in root' 'stage codepad@live.example.org /srv/a\rpp\n'
    refused 'CR CR at line end' 'stage codepad@live.example.org /srv/app\r\r\n'
    refused 'CR in comment' "# c\rd\n$ok"
    refused 'CR in unrelated row' "${ok}prod\ruction codepad@x.example.org /srv/x\n"
    refused 'CR row before fallback' "stage\r codepad@x.example.org /srv/x\n$fb"
    refused 'NUL in name' 'sta\000ge codepad@live.example.org /srv/app\n'
    refused 'NUL in root' 'stage codepad@live.example.org /srv/a\000pp\n'
    refused 'NUL in unrelated row' "${ok}production codepad@x\000\n"
    refused 'comment cuts columns' 'stage codepad@live.example.org #/srv/app\n'
    refused 'duplicate bare' "${ok}stage\n"
    refused 'duplicate same row' "$ok$ok"
    refused 'duplicate missing column' "${ok}stage codepad@x.example.org\n"
    refused 'duplicate extra column' "${ok}stage codepad@live.example.org /srv/app x\n"
    refused 'duplicate cut by comment' "${ok}stage#c\n"
    refused 'duplicate of the fallback row' "${fb}preview\n"
    refused 'bare before fallback' "stage\n$fb"
    refused 'two fallbacks' "${fb}b codepad@stage.example.net /srv/b\n"
    refused 'fallback missing column' 'preview codepad@stage.example.org\n'
    refused 'fallback extra column' 'preview codepad@stage.example.org /srv/app x\n'
    refused 'other user' 'stage root@live.example.org /srv/app\n'
    refused 'two users' 'stage codepad@a@live.example.org /srv/app\n'
    refused 'empty host' 'stage codepad@ /srv/app\n'
    refused 'port in host' 'stage codepad@live.example.org:22 /srv/app\n'
    refused 'relative root' 'stage codepad@live.example.org srv/app\n'
    refused 'unsafe root' 'stage codepad@live.example.org /srv/a;id\n'
    refused 'option host' 'stage codepad@-x.example.org /srv/app\n'
    refused 'unsafe host' 'stage codepad@x$y.example.org /srv/app\n'
    accepted CRLF 'stage codepad@live.example.org /srv/app\r\n'
    accepted 'leading whitespace' "  $ok"
    accepted 'trailing comment' 'stage codepad@live.example.org /srv/app # c\n'
    accepted 'no final newline, CR' 'stage codepad@live.example.org /srv/app\r'
    accepted 'FF in comment' "# a\014b\n$ok"
    accepted 'BOM then comment' "\357\273\277# c\n$ok"
    accepted 'commented duplicate' "$ok#stage codepad@x.example.org /srv/x\n"
    accepted 'unrelated malformed row' "${ok}production codepad@x.example.org\n"
    accepted fallback "$fb" stage.example.org
    accepted 'exact name beats host label' "${fb}$ok"
    good
}
## Lane plan: path, type, size, time and bytes of everything a --plan run could write.
snapshot()
{
    find "$P/app" "$P/remote" "$P/home" -printf '%p %y %s %T@\n' | LC_ALL=C sort
    find "$P/app" "$P/remote" "$P/home" -type f -exec sha256sum {} + | LC_ALL=C sort
}
## The candidate receipt of the fixture collections, as release-image.mjs describe prints one (its files map is all
## quick-plan.mjs reads): every file of fx-*, so the planner's inputs equal the receipt.
receipt_of()
{
    local f sep=
    printf '{"files":{'
    while IFS= read -r f
    do
        printf '%s"%s":{"mode":420,"sha256":"%s"}' "$sep" "$f" "$(sha256sum < "$P/app/$f" | cut -c1-64)"
        sep=,
    done < <(cd "$P/app" && find fx-* -type f | LC_ALL=C sort)
    printf '},"rootFiles":[]}\n'
}
## One loader that reads run/ and run@<thread>/, and one module with a handler per thread, a shared include/ helper and
## a handler with a computed import(): what the reload planner maps to worker, admin,worker and worker. A login frontend
## goes to the builder and the thread that serves it; run/ goes to every thread, the manual one included.
plan_fixture()
{
    local d=$P/app
    mkdir -p "$d/fx-loaders/runner" "$d/fx-modules/alpha/run@worker" "$d/fx-modules/alpha/run@admin" "$d/fx-modules/alpha/include"
    echo 'export default function () { this.loadTargetDirectories("run"); }' > "$d/fx-loaders/runner/module.mjs"
    echo 'export default 1;' > "$d/fx-modules/alpha/run@worker/job.mjs"
    echo 'export default async function (spec) { return import(spec); }' > "$d/fx-modules/alpha/run@worker/dyn.mjs"
    echo 'export default 2;' > "$d/fx-modules/alpha/run@admin/page.mjs"
    echo 'export const h = 1;' > "$d/fx-modules/alpha/include/helper.mjs"
    mkdir -p "$d/fx-loaders/vite" "$d/fx-modules/site/login.vue/parts" "$d/fx-modules/site/run"
    printf '// @module-directory vue vue@* *.vue\nexport default 1;\n' > "$d/fx-loaders/vite/module@builder.mjs"
    echo '<template><div /></template>' > "$d/fx-modules/site/login.vue/parts/Deep.vue"
    echo 'export default 3;' > "$d/fx-modules/site/run/all.mjs"
    echo 'text' > "$d/fx-modules/site/module.md"
    echo '{"dev":true,"threads":{"proxy":{"lifecycle":"essential","roles":{}},"worker":{"lifecycle":"service","roles":{}},"admin":{"lifecycle":"service","roles":{"servers":{"port":8001}}},"builder":{"lifecycle":"task","roles":{"builder":{}}},"login":{"lifecycle":"service","dependency":"builder","roles":{"servers":{"port":8002,"build":"login"}}},"hmr":{"lifecycle":"manual","roles":{}}}}' > "$P/registry.json"
    receipt_of > "$P/cand/receipt.json"
    cp "$P/cand/receipt.json" "$P/plan-receipt.json"
    H=$(sha256sum "$P/cand/receipt.json" | cut -d' ' -f1)
    printf '#!/bin/bash\necho "$*" >> %s/timeouts\nexec %s "$@"\n' "$P" "$REALTIMEOUT" > "$P/bin/timeout"
    chmod +x "$P/bin/timeout"
    local zero=0000000000000000000000000000000000000000000000000000000000000000 f
    for f in alpha/run@worker/job.mjs alpha/include/helper.mjs alpha/run@worker/dyn.mjs site/login.vue/parts/Deep.vue site/run/all.mjs site/module.md
    do
        sed "s|\"fx-modules/$f\":{\"mode\":420,\"sha256\":\"[0-9a-f]*\"}|\"fx-modules/$f\":{\"mode\":420,\"sha256\":\"$zero\"}|" "$P/cand/receipt.json" > "$P/base-${f##*/}"
    done
    sed "s|^{\"files\":{|{\"files\":{\"fx-modules/alpha/run@worker/old.mjs\":{\"mode\":420,\"sha256\":\"$zero\"},|" "$P/cand/receipt.json" > "$P/base-removed"
    # The deployed job.mjs differs from the candidate's in a comment, or in its value.
    for f in 1 2
    do
        sed "s|$zero|$(echo "export default $f; // old" | sha256sum | cut -c1-64)|" "$P/base-job.mjs" > "$P/base-comment-$f"
    done
    # Live format evidence of app.things: code is a String, with 3 stored records or none.
    local row='{"database":"app","collection":"things","pattern":"basedata","source":"program","template":null,"rawjson":false,"indexes":[],'
    row+='"contract":{"code":{"type":"\"String\"","mandatory":false,"unique":false,"default":null,"validate":null,"validators":null,"reference":null}},'
    echo '{"version":1,"defaultDatabase":"app","failures":[],"collections":['"$row"'"count":3}]}' > "$P/formats-records.json"
    echo '{"version":1,"defaultDatabase":"app","failures":[],"collections":['"$row"'"count":0}]}' > "$P/formats-empty.json"
}
## plan_case <label> <exit> <calls in order> <text in the output> <stored: printed | none | kept | stale:<first line>> [VAR=value...]
## Every case also requires the printed plan to end with the line that says what restarts; LAST=<text>: exactly this one.
## STATE=<words>: the receipt files afterwards (state). TIMEOUTS=<n>: every planning step (3) and the contract gate (1)
## ran under timeout --kill-after=5 <n>. MAXSECONDS: the whole run took less.
plan_case()
{
    local label=$1 rc=$2 log=$3 text=$4 stored=$5 got
    shift 5
    got=$(
        [[ $# -eq 0 ]] || export "$@"
        # Full plan block is printed only for --plan or --verbose; default runs emit concise summary + log file.
        if [[ -z ${PLANONLY-} && -z ${QUIET_RUN-} ]]; then export VERBOSE=1; fi
        start=$SECONDS
        once quick
        took=$((SECONDS - start))
        printf '%s\n' "$OUT" > "$P/out"
        block=$(sed -n '/^quick-plan 3 /,/^restart /p' <<< "$OUT")
        file=$(ls "$P"/remote/runtime/releases/*/quick-plan.txt 2> /dev/null | head -n 1)
        seen=text
        [[ $OUT = *"$text"* ]] || seen="NOTEXT '$text'"
        if [[ -z ${QUIET_RUN-} ]]
        then
            [[ ${block##*$'\n'} =~ ^restart\ (noop|scoped|full|refused):\  ]] || seen="NO RESTART LINE"
            [[ -z ${LAST-} || ${block##*$'\n'} = "$LAST" ]] || seen="LAST ${block##*$'\n'}"
        else
            [[ -z $block ]] || seen="VERBOSE-PLAN-IN-QUIET"
            [[ -z ${CHECKLOG-} ]] || {
                local logf
                logf=$(ls "$P"/app/runtime/log/*-quick-*.log 2> /dev/null | head -n 1)
                [[ -n $logf ]] && grep -q '^quick-plan 3 ' "$logf" && grep -q '^restart ' "$logf" || seen="NOLOG"
            }
        fi
        [[ -z ${PROBES-} || $(wc -l < "$P/remote/ready.calls") = "$PROBES" ]] || seen=PROBES
        if [[ -n ${BASIS-} ]]
        then
            uploaded=$P/remote/runtime/releases/$H/image/@boilerplate
            [[ ! $uploaded/tooling/ready.sh -ef $previous/image/@boilerplate/tooling/ready.sh ]] || seen=HARDLINK
            cmp -s "$P/cand/image/@boilerplate/node-version" "$uploaded/node-version" || seen=STALE
        fi
        [[ -z ${STATE-} || $(state) = "$STATE" ]] || seen="STATE $(state)"
        case $stored in
            printed) [[ -n $file && "$(cat "$file")" = "$block" ]] || seen="STORED <$(head -n 3 "$file" 2>&1)>" ;;
            exists) [[ -n $file ]] && grep -q '^quick-plan 3 ' "$file" || seen="STORED <$(head -n 3 "$file" 2>&1)>" ;;
            none) [[ -z $file ]] || seen="STORED $file" ;;
            kept) [[ -n $file && "$(cat "$file")" = earlier ]] || seen="NOT KEPT <$(head -n 3 "$file" 2>&1)>" ;;
            stale:*) [[ -n $file && "$(head -n 1 "$file")" = "${stored#stale:}"* && "$(sed '/^stale: /d' "$file")" = "$block" ]] || seen="STALE <$(head -n 2 "$file" 2>&1)>" ;;
        esac
        [[ -z ${SNAP-} ]] || { snapshot | cmp -s - "$P/snap.before" || seen=WROTE; [[ ! -e $P/app/runtime ]] || seen=LOCAL-RUNTIME; }
        [[ -z ${TIMEOUTS-} || ( $(grep -c -- "^--kill-after=5 $TIMEOUTS " "$P/timeouts") -eq 4 && $(wc -l < "$P/timeouts") -eq 4 ) ]] || seen="TIMEOUTS $(paste -sd'|' "$P/timeouts" 2>&1)"
        [[ -z ${MAXSECONDS-} || $took -lt $MAXSECONDS ]] || seen="TOOK $took s"
        [[ $rc != nonzero || $RC -eq 0 ]] || RC=nonzero
        echo "$RC|$([[ ! -e $P/log ]] || paste -sd, "$P/log")|$(destinations quick)|$seen"
    )
    if [[ $got = "$rc|$log|dest|text" ]]; then echo "ok   quick: plan: $label [$got]"; else echo "BAD  quick: plan: $label: want $rc|$log got $got"; sed 's/^/    /' "$P/out"; BAD=$((BAD + 1)); fi
}
## What restarts: each branch of quick-deploy.sh, and every doubt that ends in the full one. A lane of its own, because the
## lanes run in parallel and the boot selftest that drives this file has a time limit.
lane_restart()
{
    local noop='restart noop: no thread has changed code to load'
    local r=evidence,gate,cat,receipt,mkdir,rsync,body,restart why='read by 1 declaration(s)' v
    local n=${r%,restart} s=${r%restart}reload done='cand no no deployed'
    plan_fixture
    plan_case 'frontend edit: the builder, then the thread that serves it' 0 $s 'RELOAD --waves builder;login --timeout 600' printed "BASELINE=$P/base-Deep.vue" 'LAST=restart scoped: wave 1 builder; wave 2 login' "STATE=$done" PROBES=1 BASIS=1
    plan_case 'frontend edit, production: no second builder wait' 0 $s 'RELOAD --waves builder;login --timeout 600' printed "BASELINE=$P/base-Deep.vue" 'UNIT=NODE_BIN=/n NODE_ENV=production' "STATE=$done"
    plan_case 'documentation: nothing restarts' 0 $n 'M fx-modules/site/module.md -> none' printed "BASELINE=$P/base-module.md" "LAST=$noop" "STATE=$done" PROBES=1
    plan_case 'comments only: nothing restarts' 0 $n 'M fx-modules/alpha/run@worker/job.mjs -> none (comments or formatting only' printed "BASELINE=$P/base-comment-1" 'OLDJOB=export default 1; // old' "LAST=$noop" "STATE=$done"
    plan_case 'a value and a comment: a restart' 0 $s "M fx-modules/alpha/run@worker/job.mjs -> worker ($why)" printed "BASELINE=$P/base-comment-2" 'OLDJOB=export default 2; // old'
    plan_case 'a running manual thread is named' 0 $s "still on its earlier code: hmr (manual, pid $$)" printed "BASELINE=$P/base-all.mjs" "MANUALPID=$$"
    # Every doubt ends in the full restart with its reason, and only that restart decides the activation.
    plan_case 'retry after a failed activation' 0 $r 'restart full: the host holds code that is not activated (activation-failed.json' printed "BASELINE=$P/base-job.mjs" PREFAILED=file "STATE=$done"
    plan_case 'host files differ from the receipt' 0 $r "restart full: the host's files differ from its activated receipt: release-image: Deployed content mismatch: fx-modules/alpha/hand.mjs" printed "BASELINE=$P/base-job.mjs" HOSTDRIFT=1 "STATE=$done"
    for v in 1 3
    do
        plan_case "reload.sh exits $v" 0 $s,restart "restart full: the scoped reload failed (reload.sh exit $v)" printed "BASELINE=$P/base-job.mjs" RELOADRC=$v "STATE=$done"
    done
    plan_case 'reload.sh and the full restart fail' 75 $s,restart 'activation failed (restart exit 4)' printed "BASELINE=$P/base-job.mjs" RELOADRC=1 RESTARTRC=4 'STATE=old no cand+restart:4 -'
    plan_case 'not ready after reload and fallback: not activated' 75 $s,restart 'activation failed (ready exit 4)' printed "BASELINE=$P/base-job.mjs" READYRC=4 'STATE=old no cand+ready:4 -' PROBES=2
    plan_case 'nothing to restart, service not ready' 0 $r 'restart full: the running service is not ready (ready.sh exit 1)' printed "BASELINE=$P/base-module.md" READYAFTER=1 "STATE=$done"
    plan_case '--plan, noop' 0 evidence "$noop" none "BASELINE=$P/base-module.md" PLANONLY=1 SNAP=1
    plan_case 'use the automatic inventory without another describe' 0 evidence "$noop" none "BASELINE=$P/base-module.md" PLANONLY=1 SNAP=1 NODESCRIBE=1 "BP_QUICK_INVENTORY=$P/plan-receipt.json"
    plan_case '--plan, full' 0 evidence 'restart full: removed fx-modules/alpha/run@worker/old.mjs' none "BASELINE=$P/base-removed" PLANONLY=1 SNAP=1
    plan_case '--plan, no receipt' 0 evidence 'restart refused: no current-receipt.json on the host; this deploy needs the full release' none NORECEIPT=1 PLANONLY=1 SNAP=1
    # Under the host lock: a changed receipt is the reason, and a receipt that is gone refuses.
    plan_case 'the changed receipt is the reason of the full restart' 0 $r 'restart full: the plan is stale: current-receipt.json' 'stale:stale: current-receipt.json ' "BASELINE=$P/base-job.mjs" ATRECORD=receipt "STATE=$done"
    plan_case 'receipt gone after the plan: refused before the sync' 1 $n 'no deployed receipt to compare with' none "BASELINE=$P/base-job.mjs" ATRECORD=gone 'STATE=no no no -'
    # Production prebuilds only for a builder wave or a full restart. Check the decision before the upload.
    mkdir -p "$P/app/tooling"
    printf 'echo "prepare-$2" >> "%s/log"\n' "$P" > "$P/app/tooling/prepare-production.sh"
    local prefix=evidence,gate,cat,receipt
    plan_case 'production backend skips the prebuild' 0 $prefix,prepare-check,mkdir,rsync,body,reload 'RELOAD --waves worker' printed "BASELINE=$P/base-job.mjs" "$PROD"
    plan_case 'production builder wave prebuilds' 0 $prefix,prepare-build,mkdir,rsync,body,reload 'RELOAD --waves builder;login' printed "BASELINE=$P/base-Deep.vue" "$PROD"
    plan_case 'production full restart prebuilds' 0 $prefix,prepare-build,mkdir,rsync,body,restart,wait 'restart full: removed' printed "BASELINE=$P/base-removed" "$PROD"
}
lane_plan()
{
    local r=evidence,gate,cat,receipt,mkdir,rsync,body,restart why='read by 1 declaration(s)' v
    local n=${r%,restart} s=${r%restart}reload done='cand no no deployed'
    plan_fixture
    # What each change restarts, stored as printed.
    plan_case 'single-thread edit' 0 $s "M fx-modules/alpha/run@worker/job.mjs -> worker ($why)" printed "BASELINE=$P/base-job.mjs" 'LAST=restart scoped: wave 1 worker' "STATE=$done"
    plan_case 'shared helper' 0 $s 'M fx-modules/alpha/include/helper.mjs -> admin,worker (include/: footprint of fx-modules/alpha (importers not resolved))' printed "BASELINE=$P/base-helper.mjs"
    plan_case 'removed file' 0 $r "D fx-modules/alpha/run@worker/old.mjs -> unknown (removed; the deployed loaders are not evaluated; planner names worker via $why)" printed "BASELINE=$P/base-removed" "STATE=$done"
    plan_case 'unresolved import' 0 $s "M fx-modules/alpha/run@worker/dyn.mjs -> unknown (dynamic import at line 1; planner names worker via $why)" printed "BASELINE=$P/base-dyn.mjs"
    plan_case '--plan writes nothing' 0 evidence "M fx-modules/alpha/run@worker/job.mjs -> worker ($why)" none "BASELINE=$P/base-job.mjs" PLANONLY=1 SNAP=1
    # Under the host lock: a record that changed after the plan was read, the receipt itself unchanged or not.
    plan_case 'failed activation after the plan' 0 $r 'stale: activation-failed.json none at plan time' 'stale:stale: activation-failed.json none at plan time, ' "BASELINE=$P/base-job.mjs" ATRECORD=failed "STATE=$done"
    plan_case 'pending copy after the plan' 0 $r 'stale: activation-pending.json none at plan time' 'stale:stale: activation-pending.json none at plan time, ' "BASELINE=$P/base-job.mjs" ATRECORD=pending
    plan_case 'receipt replaced after the plan' 0 $r 'stale: current-receipt.json' 'stale:stale: current-receipt.json ' "BASELINE=$P/base-job.mjs" ATRECORD=receipt
    plan_case 'image differs from the plan' 0 $r 'stale: candidate receipt' 'stale:stale: candidate receipt ' "BASELINE=$P/base-job.mjs" CANDSKEW=1
    # A planning step never stops the deploy, and its limit is a positive integer or 120.
    for v in 0 abc -1 1.5 010
    do
        plan_case "timeout <$v> reads as 120" 0 $s "M fx-modules/alpha/run@worker/job.mjs -> worker ($why)" printed "BASELINE=$P/base-job.mjs" "QUICK_PLAN_TIMEOUT_SECONDS=$v" TIMEOUTS=120
    done
    plan_case 'timeout <7>' 0 $s "M fx-modules/alpha/run@worker/job.mjs -> worker ($why)" printed "BASELINE=$P/base-job.mjs" QUICK_PLAN_TIMEOUT_SECONDS=7 TIMEOUTS=7
    plan_case 'quick-plan.mjs fails' 0 $r 'advisory plan unavailable: quick-plan exit 70' printed "BASELINE=$P/base-job.mjs" QPFAIL=70
    plan_case 'evidence read fails' 0 $r 'advisory plan unavailable: evidence exit 255' printed "BASELINE=$P/base-job.mjs" SSHFAIL=evidence
    plan_case 'quick-plan.mjs ignores SIGTERM' 0 $r 'advisory plan unavailable: quick-plan exit 137' printed "BASELINE=$P/base-job.mjs" QPHANG=1 QUICK_PLAN_TIMEOUT_SECONDS=1 MAXSECONDS=15
    plan_case 'describe prints nothing: no host read' 0 ${r#evidence,} 'advisory plan unavailable: describe exit 0, no plan' printed "BASELINE=$P/base-job.mjs" NODESCRIBE=1
    plan_case 'refused retry keeps the stored plan' 1 $n 'differ from what this code renders' kept "BASELINE=$P/base-job.mjs" PRESTORED=1 DRIFT=1
    # The contract gate is the one blocking step: before the upload, after the quick blockers.
    plan_case 'contract refusal stops before the upload' 1 evidence,gate,cat,receipt,contract \
        'contract refusal: rpc:alpha/lookup: caller fx-modules/beta/run@servers/ask.mjs:2 has no handler in the candidate' none "BASELINE=$P/base-job.mjs" CONTRACTREFUSE=1
    plan_case 'contract gate did not run' 1 evidence,gate,cat,receipt,contract 'contract gate did not run: contract-plan: injected (exit 2). Use the full release' none "BASELINE=$P/base-job.mjs" GATEFAIL=1
    plan_case 'contract gate times out' 1 evidence,gate,cat,receipt,contract 'contract gate did not run: timed out after 1s (exit 137). Use the full release' none \
        "BASELINE=$P/base-job.mjs" GATEHANG=1 QUICK_PLAN_TIMEOUT_SECONDS=1 MAXSECONDS=20
    # Database formats: a changed definition makes the gate read the live formats once (formats), then decide again.
    local f=evidence,gate,cat,receipt,contract,formats,contract
    plan_case 'database refusal names the migration path' 1 $f 'contract refusal: db:app/things: type change "String" -> "Number" code: existing records need a migration' none \
        "BASELINE=$P/base-job.mjs" FORMATREAL=1 "FORMATSFILE=$P/formats-records.json"
    plan_case 'database refusal: the fail text puts the migration before the full release' 1 $f \
        'first migrate the stored records or release a compatibility sequence (the lines above name both), then use the full release' none \
        "BASELINE=$P/base-job.mjs" FORMATREAL=1 "FORMATSFILE=$P/formats-records.json"
    plan_case 'no stored record: the type change is downgraded and the deploy goes on' 0 $f,mkdir,rsync,body,reload 'needs format evidence: basedata/things' printed \
        "BASELINE=$P/base-job.mjs" FORMATREAL=1 "FORMATSFILE=$P/formats-empty.json"
    plan_case 'format evidence unreadable: the gate refuses' 1 $f \
        'contract refusal: database format gate did not run: live definitions unreadable (the deployment answered no format evidence)' none "BASELINE=$P/base-job.mjs" FORMATREAL=1
    plan_case 'format evidence read fails: the gate refuses' 1 $f 'live definitions unreadable (the format evidence read failed (exit 255))' none \
        "BASELINE=$P/base-job.mjs" FORMATREAL=1 SSHFAIL=formats
    plan_case 'no definition changed: no format read' 0 evidence,gate,cat,receipt,contract,mkdir,rsync,body,reload "M fx-modules/alpha/run@worker/job.mjs -> worker ($why)" printed \
        "BASELINE=$P/base-job.mjs" FORMATREAL=plain
    # Concise default output, log file creation after planning, and flag-order independence for --verbose --plan / --plan --verbose.
    plan_case 'default concise output writes full plan to log after planning' 0 $s 'plan: scoped — wave 1 worker' exists \
        "BASELINE=$P/base-job.mjs" QUIET_RUN=1 CHECKLOG=1
    plan_case '--verbose --plan is read-only' 0 evidence 'restart scoped: wave 1 worker' none \
        "BASELINE=$P/base-job.mjs" "QARGS=--verbose --plan" PLANONLY= SNAP=1
    plan_case '--plan --verbose is read-only' 0 evidence 'restart scoped: wave 1 worker' none \
        "BASELINE=$P/base-job.mjs" "QARGS=--plan --verbose" PLANONLY= SNAP=1
}
declare -A COUNT=([flow]=81 [forms]=122 [declarations]=132 [rollback]=15 [activation]=30 [plan]=32 [restart]=22)
# BEGIN run
failed=0
for lane in flow forms declarations rollback activation plan restart
do
    (setup "$lane"; "lane_$lane"; echo "lane $lane done: $BAD bad") > "$scratch/$lane.txt" 2>&1 &
done
wait
for lane in flow forms declarations rollback activation plan restart
do
    ok=$(grep -c '^ok ' "$scratch/$lane.txt")
    echo "$lane: $ok of ${COUNT[$lane]} cases ok"
    [[ $ok -eq ${COUNT[$lane]} ]] && grep -qx "lane $lane done: 0 bad" "$scratch/$lane.txt" || { failed=1; grep -v '^ok ' "$scratch/$lane.txt"; }
done
setup nolog
got=$(export NOLOG=1; once full; rm -f "$P/hosts"; destinations full)
[[ $got = 'NO LOG' ]] || { failed=1; echo "BAD  a missing call log reads as '$got'"; }
## control <label> <script> <sed program> <lane> <what a failing row must show>
control()
{
    local out="$scratch/controls/$1.txt"
    setup control
    sed -i "$3" "$T/$2"
    ! cmp -s "$T/$2" "$TOOLING/$2" && bash -n "$T/$2" || { failed=1; echo "BAD  control $1: the mutation did not apply"; return; }
    "lane_$4" > "$out" 2>&1
    if grep '^BAD ' "$out" | grep -qE -- "$5"; then echo "control $1: $(grep -c '^BAD ' "$out") rows fail"; else failed=1; echo "BAD  control $1: no failing row shows '$5'"; fi
}
if [[ ${2-} = --controls ]]
then
    mkdir -p "$scratch/controls"
    X=other.example.net
    control full-gate deploy-release.sh '/<<< "\$GATE"/s/codepad@\$HOST/codepad@'$X'/' flow "DEST gate codepad@$X"
    control full-marker deploy-release.sh '/test -e/s/codepad@\$HOST/codepad@'$X'/' flow "DEST test codepad@$X"
    control full-mkdir deploy-release.sh '/"mkdir -p/s/codepad@\$HOST/codepad@'$X'/' flow "DEST mkdir codepad@$X"
    control full-rsync deploy-release.sh '/^rsync/s/codepad@\$HOST/codepad@'$X'/' flow "DEST rsync codepad@$X"
    control full-body deploy-release.sh 's/root@\$HOST/root@'$X'/' flow "DEST body root@$X"
    control full-body-user deploy-release.sh 's/root@\$HOST/codepad@$HOST/' flow 'DEST body codepad@live'
    control quick-ssh quick-deploy.sh '/^SSH=/s/codepad@\$HOST/codepad@'$X'/' flow "DEST gate codepad@$X"
    control quick-rsync quick-deploy.sh '/^bp_deploy_log_errors rsync/s/codepad@\$HOST/codepad@'$X'/' flow "DEST rsync codepad@$X"
    for n in 1 2 3; do control "full-lowercase-$n" deploy-release.sh 's/^LABEL=\${LABEL,,}/&; HOST=${HOST,,}/' flow 'DEST gate codepad@live.example.org /srv/Mixed'; done
    control quick-lowercase quick-deploy.sh 's/^LABEL=\${LABEL,,}/&; HOST=${HOST,,}/' flow 'DEST gate codepad@live.example.org /srv/Mixed'
    control full-no-recheck deploy-release.sh '/^bp_service_gate "\$project_dir"/d' flow 'full: mode changed before the re-check'
    control quick-no-recheck quick-deploy.sh '/^bp_service_gate "\$project_dir"/d' flow 'quick: mode changed before the re-check'
    control full-no-wait deploy-release.sh 's/if \[\[ \$mode = production \]\]/if false/' flow 'full: production waits'
    control quick-no-wait quick-deploy.sh 's/if \[\[ \$mode = production \&\& \$quick_branch = full \]\]/if false/' flow 'quick: production waits'
    control full-ready-first deploy-release.sh '/^    if \[\[ \$mode = production \]\]/i\    bash @boilerplate/tooling/ready.sh --wait 300' flow 'full: production: readiness waits after the builder'
    control quick-ready-first quick-deploy.sh '/^if \[\[ \$mode = production && /i\bash @boilerplate/tooling/ready.sh --wait 300' flow 'quick: production: readiness waits after the builder'
    control no-start-allowed deploy-release.sh '/^\[\[ \$START = 1 /d' flow 'no-start on a production unit'
    control mode-uploaded deploy-release.sh '/^rm -f -- .*unit-mode/d' flow UPLOADED-MODE-FILE
    control hint-unquoted quick-deploy.sh 's/ "\$HINT" | strip_refusal || rc=\$?$/ "$FULL_RELEASE" | strip_refusal || rc=$?/' flow 'quick: arguments, production.*ARGC'
    control hint-name-unquoted quick-deploy.sh '/^printf -v FULL_RELEASE/s/%q/%s/' flow 'hint names <preview;blue>, drifted'
    for s in deploy-release quick-deploy; do control "rsync-ignored-$s" $s.sh '/^\(bp_deploy_log_errors \)\?rsync/s/$/ || true/' flow 'rsync fails'; done
    control hmr-entry hmr.sh 's/readlink -f --/echo/' flow 'hmr: symlink chain'
    for s in full quick; do for k in preflight re-check; do control "glob-$s-$k" service-control-sync.sh 's|=\[A-Za-z0-9_\./|=[][A-Za-z0-9_./|g; s/^    IFS=. . read -ra tokens.*/    tokens=(${environment[0]})/' forms "$s: $k <NODE_ENV=\[d\]evelopment>"; done; done
    control absent-mode service-control-sync.sh '/^    \[\[ \${#modes\[@\]} -eq 1/i [[ ${#modes[@]} -gt 0 ]] || modes=(development)' forms 'preflight <NODE_BIN=/n>'
    control repeated-mode service-control-sync.sh '/^    \[\[ \${#modes\[@\]} -eq 1/i modes=("${modes[@]:0:1}")' forms 'preflight <NODE_ENV=production NODE_ENV=development>'
    control no-duplicate-rule deployment-target.sh '/carry its name"$/d' declarations 'duplicate bare'
    control backup-after-stop deploy-release.sh '/^previous_backup=/,/no complete cold backup/d; /^backup_tool=/a previous_backup=$(for marker in runtime/releases/backup-*/complete; do [[ -f $marker ]] \&\& echo "$marker"; done)' flow 'full: no complete cold backup'
    control receipt-before-restart quick-deploy.sh '/^mv -T "\$pending_tmp" "\$pending"$/a cp "$candidate/receipt.json" runtime/releases/current-receipt.json' activation 'quick: restart fails'
    control rm-before-rename quick-deploy.sh '/^    if pending_is_candidate && mv/i\    rm -f "$pending"' activation 'quick: restart fails'
    # Bypasses the link count and the same-file test together: either alone still refuses a hard link to current.
    for k in symlink 'hard link'
    do
        control "failure-guard-reduced-${k// /}" quick-deploy.sh 's/^    if pending_is_candidate && mv/    if [[ -f $pending ]] \&\& mv/' activation "quick: pending made a $k to current"
    done
    control failure-hash-dropped quick-deploy.sh 's/^    if pending_is_candidate && mv/    if receipt_file_ok "$pending" \&\& mv/' activation 'quick: pending replaced, then the restart fails'
    control promotion-guard-dropped quick-deploy.sh 's/^if ! pending_is_candidate$/if [[ $(sha256sum < "$pending" | cut -c1-64) != "$receipt_sha" ]]/' activation \
        'quick: pending made a symlink to the candidate bytes'
    control tmp-rm-dropped quick-deploy.sh '/^rm -f "\$pending_tmp"$/d' activation 'quick: temp name a hard link'
    control presync-guard-dropped quick-deploy.sh '/^        echo "Quick deploy refused: \$f is a symlink/{n;d}' activation 'quick: leftover pending symlink'
    control failed-guard-dropped quick-deploy.sh 's/^for f in "\$pending" "\$failed"$/for f in "$pending"/' activation 'quick: failed record is a directory'
    control locked-recheck-dropped quick-deploy.sh 's/^if \[\[ \$changed -eq 0 \]\]/if false \&\& [[ $changed -eq 0 ]]/' activation 'quick: identical receipt, leftover gone before the lock'
    control upload-deletes-marker quick-deploy.sh 's/ --exclude=\/deployed//' activation 'quick: retry upload keeps an earlier deployed marker'
    control pending-before-sync quick-deploy.sh '/^rm -f "\$pending_tmp"$/,/^mv -T "\$pending_tmp" "\$pending"$/d; /^# BEGIN code sync$/i rm -f "$pending_tmp"; cp "$candidate/receipt.json" "$pending_tmp"; mv -T "$pending_tmp" "$pending"' \
        activation 'quick: sync not verified'
    control rename-on-mismatch quick-deploy.sh '/^if ! pending_is_candidate$/,/^fi$/s/^    exit 75$/    mv -T "$pending" "$failed"; exit 75/' activation 'quick: pending replaced during the restart'
    control failed-read-before-guard quick-deploy.sh '/^for f in "\$pending" "\$failed"$/i [[ ! -e $failed ]] || tail -n 1 "$failed"' activation 'quick: failed record is a FIFO'
    control backup-before-refusals quick-deploy.sh '/^backup="\$project_dir\/runtime\/releases\/quick-/,/^mkdir -p "\$backup"$/d; /^for f in "\$pending" "\$failed"$/i backup="$project_dir/runtime/releases/quick-$(date +%Y%m%d-%H%M%S)-${receipt_sha:0:12}"; mkdir -p "$backup"' \
        activation 'quick: refused attempt keeps every usable backup'
    control refusal-line-doubled quick-deploy.sh '/^\[\[ \$rc -eq 0 || -z \$refused \]\] || exit "\$rc"$/d' activation \
        'quick: (leftover pending|failed record).*(refused|FIFO).*LINES 2'
    control preflight-status-remapped quick-deploy.sh 's/^\[\[ \$rc -eq 0 || -z \$refused \]\] || exit "\$rc"$/[[ $rc -ne 76 ]] || exit 1/' activation \
        'quick: preDeployCheck exits 76'
    control advisory-link-test-dropped quick-deploy.sh "s/ || test -L '\\\$r\\/activation-[a-z]*\\.json'//g" activation 'quick: identical receipt, dangling (failed|pending)'
    control plan-upload-deletes-plan quick-deploy.sh 's/ --exclude=\/quick-plan.txt//' plan 'refused retry keeps the stored plan'
    control plan-locked-receipt-only quick-plan.sh 's/for word in \$(bp_quick_baseline)$/for word in $(bp_quick_baseline | cut -d" " -f1)/' plan 'failed activation after the plan'
    control plan-stale-ignored quick-plan.sh "s/\[\[ \$1 = 'stale: '\* \]\]/false/" restart 'the changed receipt is the reason'
    control plan-drift-ignored quick-deploy.sh 's/^if \[\[ \$quick_branch != full \]\] \&\& ! drift=/if false \&\& ! drift=/' restart 'host files differ from the receipt'
    control plan-failed-reload-kept quick-deploy.sh 's/ || { quick_branch=full quick_reason="the scoped reload failed.*$/ || true/' restart 'reload.sh exits 1'
    control remote-errors-unlogged quick-deploy.sh "s/^} <<'REMOTE' | bp_deploy_log_errors /} <<'REMOTE' | /" activation 'quick: restart fails.*LOG without'
    control leftover-ignored quick-deploy.sh 's/^    bp_deploy_log_errors "\${SSH\[@\]}" "test -e .*" ||$/    false ||/' activation 'quick: identical retry'
    control rollback-host rollback-release.sh 's/root@\$HOST/root@'$X'/' rollback "DEST body root@$X"
    control rollback-user rollback-release.sh 's/root@\$HOST/codepad@$HOST/' rollback 'DEST body codepad@live'
    control rollback-backup-split rollback-release.sh 's/"\${BACKUP@Q}"/"$BACKUP"/' rollback 'rollback: backup path </srv/app/runtime/releases/backup-before deploy>'
    control rollback-backup-refused rollback-release.sh '/^echo "Rolling back/i [[ $BACKUP =~ ^/[A-Za-z0-9._/@+:,=%-]+$ ]] || fail unsafe' rollback 'rollback: backup path </srv/app/runtime/releases/backup-before deploy>'
fi
[[ $failed -eq 0 ]] || { echo "deployment target checks FAILED"; exit 1; }
echo "deployment target checks passed"
