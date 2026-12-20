#!/bin/bash
# The plan of quick-deploy.sh, which sources this file. Its last line says what the deploy restarts. It is printed
# before the first mutation (quick_plan_advise, in the source checkout). Under the host lock, after every refusal, it is
# stored beside the receipt (quick_plan_store) and its last line becomes the branch that runs (quick_plan_branch).
# A contract refusal is decided again, blocking, by quick-deploy.sh's gate.
# bp_quick_baseline, bp_quick_bytes, bp_quick_evidence, bp_format_evidence, quick_plan_store, quick_plan_branch and
# quick_plan_manual run on the host, shipped with declare -f.
# A failure, an empty output or a timeout of any planning step prints a fallback text that asks for the full restart,
# and the deploy goes on.
QUICK_PLAN_HEAD='quick-plan 3 (the last line is what this deploy restarts; a contract refusal stops it)'

# The receipt and both activation records, one word each, from the project root: a regular file's sha256, or what
# the name is instead. Non-regular files are never opened (a FIFO would block). Always exits 0.
bp_quick_baseline()
{
    local name f v out=
    for name in current-receipt activation-pending activation-failed
    do
        f=runtime/releases/$name.json
        if [[ -f $f ]]
        then
            v=$(sha256sum < "$f" 2> /dev/null | cut -c1-64) || v=
            [[ -n $v ]] || v=unreadable
        elif [[ -L $f && ! -e $f ]]
        then
            v=dangling
        elif [[ -e $f ]]
        then
            v=other
        else
            v=none
        fi
        out+=" $name=$v"
    done
    echo "${out# }"
}

# The live database formats as one JSON line, or 'unavailable <reason>': $2 is the base64 of the read-only projection
# (format-evidence.mjs --print-eval), sent by the source checkout so the host runs the candidate's projection. A CLI
# eval writes no file. The CLI reads /dev/null: the calling script arrives on bash's stdin. Always exits 0.
bp_format_evidence()
{
    local expr out
    cd "$1" 2> /dev/null || { echo "unavailable the project directory is unreadable"; return 0; }
    expr=$(printf '%s' "${2-}" | base64 -d 2> /dev/null) || expr=
    [[ -n $expr ]] || { echo "unavailable no projection text"; return 0; }
    out=$(bash @boilerplate/tooling/cli.sh eval "return await $expr" < /dev/null 2> /dev/null | head -n 1) || out=
    if [[ $out = '{'* ]]; then echo "$out"; else echo "unavailable cli.sh eval answered no JSON"; fi
}

# The deployed bytes of the .mjs files that differ from the candidate, one 'bytes <base64> <path>' line each, at most 50:
# quick-plan.mjs proves a comments-only change from them, and a file without a line counts as changed code. $1 is the
# base64 of gzipped 'sha256sum -c' lines of the candidate. Always exits 0.
bp_quick_bytes()
{
    local line count=0
    while IFS= read -r line
    do
        [[ $line = *': FAILED' && -f ${line%: FAILED} && ! -L ${line%: FAILED} ]] || continue
        (( ++count <= 50 )) || break
        echo "bytes $(base64 -w0 < "${line%: FAILED}") ${line%: FAILED}"
    done < <(printf '%s' "${1-}" | base64 -d 2> /dev/null | gzip -dc 2> /dev/null | LC_ALL=C sha256sum -c --quiet 2> /dev/null)
    return 0
}

# Read-only evidence for quick-plan.mjs: the baseline line, the live thread registry (reload.sh's expression and whether
# the Vite dev server serves the builds; a CLI eval writes no file), the deployed receipt as base64, so its bytes and its
# sha256 survive the transport, the live database formats (bp_format_evidence with $2) as base64 or
# 'unavailable <reason>', and the deployed bytes of the changed .mjs files (bp_quick_bytes with $3).
# The CLI reads /dev/null: this script itself arrives on bash's stdin.
bp_quick_evidence()
{
    local registry formats
    cd "$1" || return 1
    echo 'quick-evidence 2'
    echo "baseline $(bp_quick_baseline)"
    registry=$(bash @boilerplate/tooling/cli.sh eval 'JSON.stringify({ dev: ß.DEV === true, viteServe: !!ß.VITE_SERVE, threads: Object.fromEntries(ß.thread.list().map((t) => [t, ß.thread(t)])) })' < /dev/null 2> /dev/null | head -n 1) || registry=
    if [[ $registry = '{'* ]]; then echo "registry $registry"; else echo 'registry unavailable'; fi
    if [[ -f runtime/releases/current-receipt.json ]]; then echo "receipt $(base64 -w0 < runtime/releases/current-receipt.json)"; else echo 'receipt none'; fi
    formats=$(bp_format_evidence . "${2-}")
    if [[ $formats = '{'* ]]; then echo "formats $(printf '%s' "$formats" | base64 -w0)"; else echo "formats $formats"; fi
    bp_quick_bytes "${3-}"
}

# The candidate receipt's .mjs files as 'sha256sum -c' lines, gzipped, base64. A name JSON had to escape is left out.
quick_plan_sums()
{
    tr -d '\n' <<< "$1" | grep -oE '"[^"\\]+\.mjs": *\{[^}]*\}' | sed -nE 's/^"([^"]+)": *\{.*"sha256": *"([0-9a-f]{64})".*$/\2  \1/p' | gzip -c | base64 -w0
}

# Seconds each planning step may take: QUICK_PLAN_TIMEOUT_SECONDS only as a positive integer, since timeout reads 0
# as "no limit" and a leading zero is not a decimal; anything else is the default.
quick_plan_timeout()
{
    if [[ ${QUICK_PLAN_TIMEOUT_SECONDS-} =~ ^[1-9][0-9]*$ ]]; then echo "$QUICK_PLAN_TIMEOUT_SECONDS"; else echo 120; fi
}

# Sets PLAN_TEXT and PLAN_SUMMARY; prints PLAN_TEXT for --plan or verbose runs, otherwise PLAN_SUMMARY.
# Sets PLAN_RECEIPT_SHA (the candidate receipt the plan read) and PLAN_BASELINE (the host's baseline line)
# only for a real plan, so a fallback is never reported stale. Uses SOURCE, FRAMEWORK, PROJECT and SSH of
# quick-deploy.sh. Each step runs under timeout --kill-after, so a child that ignores SIGTERM ends too.
quick_plan_advise()
{
    local limit receipt= evidence= raw= text= summary= first= rc=0 step=describe projection sums=
    limit=$(quick_plan_timeout)
    # Local and quick (it prints a constant), so it is not one of the timed planning steps.
    projection=$(node @boilerplate/tooling/format-evidence.mjs --print-eval 2> /dev/null | base64 -w0) || projection=
    PLAN_RECEIPT_SHA= PLAN_BASELINE= PLAN_SUMMARY=
    # An automatic dispatcher can supply the inventory it just computed. The image hash below still detects
    # a stale plan, and both the contract and install guards run against the actual image in quick-deploy.sh.
    if [[ -n ${BP_QUICK_INVENTORY:-} && -f $BP_QUICK_INVENTORY && ! -L $BP_QUICK_INVENTORY ]]
    then
        receipt=$(timeout --kill-after=5 "$limit" cat -- "$BP_QUICK_INVENTORY") || rc=$?
    else
        receipt=$(timeout --kill-after=5 "$limit" node @boilerplate/tooling/release-image.mjs describe --framework "$FRAMEWORK" --application "$SOURCE" 2> /dev/null) || rc=$?
    fi
    # An empty receipt is a failed describe: no host is asked for evidence it would be compared with.
    if [[ $rc -eq 0 && -n $receipt ]]
    then
        step=evidence
        sums=$(quick_plan_sums "$receipt") || sums=
        # The checksums are part of the script on stdin: an argument of their size would not fit one command line.
        evidence=$(timeout --kill-after=5 "$limit" "${SSH[@]}" bash -s -- "$PROJECT" "$projection" <<< "set -uo pipefail
$(declare -f bp_quick_baseline bp_format_evidence bp_quick_bytes bp_quick_evidence)
bp_quick_evidence \"\$@\" '$sums'") || rc=$?
    fi
    if [[ $rc -eq 0 && -n $evidence ]]
    then
        step=quick-plan
        raw=$(timeout --kill-after=5 "$limit" node --expose-internals @boilerplate/tooling/quick-plan.mjs --with-summary --root "$SOURCE" --candidate <(printf '%s\n' "$receipt") --evidence <(printf '%s\n' "$evidence") 2> /dev/null) || rc=$?
        first=${raw%%$'\n'*}
        if [[ $first = 'summary-b64 '* ]]
        then
            summary=$(printf '%s' "${first#summary-b64 }" | base64 -d 2> /dev/null) || summary=
            text=${raw#*$'\n'}
        else
            text=$raw
        fi
    fi
    if [[ $rc -eq 0 && ${text##*$'\n'} =~ ^restart\ (noop|scoped|full|refused):\  ]]
    then
        PLAN_RECEIPT_SHA=$(printf '%s\n' "$receipt" | sha256sum | cut -c1-64)
        PLAN_BASELINE=$(sed -n '2s/^baseline //p' <<< "$evidence")
    else
        [[ $rc -ne 0 ]] || rc='0, no plan'
        text="$QUICK_PLAN_HEAD
advisory plan unavailable: $step exit $rc
restart full: advisory plan unavailable: $step exit $rc"
        summary="plan: full restart — advisory plan unavailable: $step exit $rc"
    fi
    PLAN_TEXT=$text
    PLAN_SUMMARY=${summary:-plan: ${PLAN_TEXT##*$'\n'}}
    if [[ -n ${PLAN_ONLY:-} || ${BP_DEPLOY_VERBOSE:-0} == 1 ]]
    then
        printf '%s\n' "$PLAN_TEXT"
    else
        printf '%s\n' "$PLAN_SUMMARY"
    fi
}

# A line found after the plan was printed: printed now and stored ahead of the plan.
quick_plan_stale()
{
    echo "stale: $1"
    if [[ -n ${BP_DEPLOY_LOG:-} ]]; then printf 'stale: %s\n' "$1" >> "$BP_DEPLOY_LOG"; fi
    PLAN_TEXT="stale: $1"$'\n'$PLAN_TEXT
}

# On the host, under the host lock and after every refusal, with quick_plan_b64 and quick_plan_baseline set by the
# remote script's prefix. Every record that differs from what the plan read gets a stale: line, printed and stored
# first; a failed activation leaves current-receipt.json as it was, so the receipt alone would not show it.
# Then sets the branch of this deploy (quick_plan_branch).
# The temp file sits outside the receipt directory, which a concurrent attempt's upload rsync --delete rewrites.
# Never fails the deploy.
quick_plan_store()
{
    local candidate=$1 sha=$2 text stale= word name before after tmp
    local -A was=()
    text=$(printf '%s' "${quick_plan_b64-}" | base64 -d 2> /dev/null) || text=
    quick_plan_branch "$text"
    [[ -n $text ]] || return 0
    if [[ -n ${quick_plan_baseline-} ]]
    then
        for word in $quick_plan_baseline; do was[${word%%=*}]=${word#*=}; done
        for word in $(bp_quick_baseline)
        do
            name=${word%%=*}
            after=${word#*=}
            before=${was[$name]-unread}
            [[ $before != "$after" ]] || continue
            echo "stale: $name.json ${before:0:12} at plan time, ${after:0:12} under the lock"
            stale+="stale: $name.json ${before:0:12} at plan time, ${after:0:12} under the lock"$'\n'
        done
    fi
    [[ -z $stale ]] || quick_plan_branch "$stale$text"
    tmp=runtime/releases/.quick-plan.$sha.$$.tmp
    if ! { printf '%s%s\n' "$stale" "$text" > "$tmp" && mv -T "$tmp" "$candidate/quick-plan.txt"; } 2> /dev/null
    then
        rm -f "$tmp" 2> /dev/null
        echo 'advisory plan not stored beside the receipt (the write failed)'
    fi
    return 0
}

# Sets quick_branch (noop, scoped or full), quick_waves (reload.sh --waves) and quick_reason from a plan text. The last
# line decides, and only while no record changed since the plan read it; everything else is a full restart.
quick_plan_branch()
{
    local last=${1##*$'\n'} thread='[A-Za-z0-9_-]+' waves
    quick_branch=full quick_waves= quick_reason='the plan did not arrive or its last line is not readable'
    if [[ $1 = 'stale: '* ]]
    then
        quick_reason="the plan is ${1%%$'\n'*}"
    elif [[ $last = 'restart full: '* ]]
    then
        quick_reason=${last#restart full: }
    elif [[ $last = 'restart refused: '* ]]
    then
        quick_reason="the plan asked for the full release, but no gate refused: ${last#restart refused: }"
    elif [[ -z ${quick_plan_baseline-} ]]
    then
        quick_reason='the plan names no host baseline to compare with'
    elif [[ $last = 'restart noop: '* ]]
    then
        quick_branch=noop quick_reason=${last#restart noop: }
    elif [[ $last = 'restart scoped: '* ]]
    then
        waves=$(sed -E 's/^restart scoped: //; s/(^|; )wave [0-9]+ /\1/g; s/; /;/g' <<< "$last")
        [[ ! $waves =~ ^$thread(,$thread)*(\;$thread(,$thread)*)*$ ]] || { quick_branch=scoped quick_waves=$waves quick_reason=${last#restart scoped: }; }
    fi
}

# Names each manual thread (an HMR session) that runs and loads a changed file: the plan's 'not restarted:' line lists the
# candidates, the current run's process record says which one is alive. No branch but the full restart ends it.
quick_plan_manual()
{
    local t pid names
    names=$(printf '%s' "${quick_plan_b64-}" | base64 -d 2> /dev/null | sed -n 's/^not restarted: \([A-Za-z0-9_,-]*\) (manual).*/\1/p') || names=
    for t in ${names//,/ }
    do
        pid=$(cat "$(dirname "$(readlink -f project.log)")"/threads/*."$t"/current/process.json 2> /dev/null | sed -n 's/.*"pid":[ ]*\([0-9]*\).*/\1/p' | head -n 1) || pid=
        [[ -z $pid ]] || ! kill -0 "$pid" 2> /dev/null || echo "still on its earlier code: $t (manual, pid $pid); stop and start it to load this deploy"
    done
    return 0
}

# Sets FORMAT_EVIDENCE to a file in $CANDIDATE that holds the live formats (one JSON line) or 'unavailable <reason>',
# for the second run of quick-deploy.sh's contract gate. One read-only SSH call, under the gate's time limit.
quick_plan_formats()
{
    local projection out rc=0
    FORMAT_EVIDENCE=$CANDIDATE/format-evidence.txt
    projection=$(node @boilerplate/tooling/format-evidence.mjs --print-eval 2> /dev/null | base64 -w0) || projection=
    out=$(timeout --kill-after=5 "$1" "${SSH[@]}" bash -s -- "$PROJECT" "$projection" <<< "set -uo pipefail
$(declare -f bp_format_evidence)
bp_format_evidence \"\$@\"") || rc=$?
    [[ $rc -eq 0 && -n $out ]] || out="unavailable the format evidence read failed (exit $rc)"
    printf '%s\n' "$out" > "$FORMAT_EVIDENCE"
}
