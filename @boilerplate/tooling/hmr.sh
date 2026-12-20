#!/bin/bash
# Authoring-side helper for @vue-modules/vite-hmr: uploads the working tree's frontend and handler directories (the
# overlay) and its application collections to a deployment, and manages the on-demand `vite-hmr` manual thread via
# `cli.sh vite-hmr`.
#
# What a session's backend runs: the application collections (no `@` prefix) of this working tree, uploaded whole, as
# the session's first source generation; framework (`@`) collections as deployed; over both the overlay's channel
# handler files, framework modules' handlers included. Refused sources, or ones that do not boot, fail the start: it
# never falls back to the deployed tree. Where the deployment composes no application collection, the backend runs from
# the deployed tree and the start says so.
#
# One folder per session: a start uploads into runtime/temporary/hmr-uploads/<session id>/ ({src,sources}), which the
# worker claims as runtime/temporary/hmr/<build>/session-<session id>/. Hold, apply, release and an apply's rebuild
# name the session this checkout started; the remote processes refuse them for any other. A refused apply says how far
# it got: the running session got no hold, file, handler or reload from it.
#
# Limit, older frameworks: where the deployed framework predates uploaded sources, an application deployment is
# refused before anything is uploaded, and a framework-only one starts from the shared runtime/temporary/hmr/<build>/
# folders. There this script only compares the session before the hold and before the rebuild: a session replaced after
# that comparison can still get the hold, the files in the shared folders, the handlers and a full reload. Remedy:
# deploy the framework.
#
# Usage:
#   bash @boilerplate/tooling/hmr.sh start <deployment> <buildname> [lang] [--port 8443] [--ttl 120]
#   bash @boilerplate/tooling/hmr.sh apply [--rebuild]    # hold browser updates, sync, activate changed channel handlers
#                                                         # in the backend (open tabs included), then release the updates;
#                                                         # changed application code becomes the next backend source
#                                                         # generation (never restarted automatically)
#   bash @boilerplate/tooling/hmr.sh restart              # restart the session backend from its current source generation
#                                                         # (changed includes and other application code); prints the time
#                                                         # and the generation; falls back once to the previous generation
#   bash @boilerplate/tooling/hmr.sh status
#   bash @boilerplate/tooling/hmr.sh stop
#
# <deployment> is a name in the application's root deployments.txt (see deployment-target.sh).
set -Eeuo pipefail

# Every refusal and failure of this script is one message, this one; SAID tells an exit trap it was given. A tool's own
# stderr (rsync, ssh) is passed through as the cause; it is not a second message of this script.
fail()
{
    echo "hmr: $*" >&2
    SAID=1
    exit 1
}

SOURCE="${HMR_SOURCE:-$PWD}"
[[ -d "$SOURCE/@boilerplate" ]] || SOURCE=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)
SESSION_FILE="$SOURCE/runtime/temporary/hmr-session.env"
HINT="the running session must be stopped by its user or expire; then run hmr.sh start"

# resolve_target: which host and instance root a deployment name means (deployments.txt).
# From the real script location: hmr.sh may be started through a symlink of its own.
# shellcheck source=deployment-target.sh
source "$(dirname -- "$(readlink -f -- "${BASH_SOURCE[0]}")")/deployment-target.sh"

remote_cli()
{
    local host="$1" project="$2"
    shift 2
    local cmd
    printf -v cmd 'cd %q && bash @boilerplate/tooling/cli.sh' "$project"
    local arg
    for arg in "$@"
    do
        printf -v cmd '%s %q' "$cmd" "$arg"
    done
    ssh -o BatchMode=yes -o ConnectTimeout=15 "codepad@$host" "$cmd"
}

# One remote command whose answer decides the next message: prints it and keeps it in CLI_OUT.
run_cli()
{
    local rc=0
    CLI_OUT="$(remote_cli "$@" 2>&1)" || rc=$?
    printf '%s\n' "$CLI_OUT"
    return "$rc"
}

# Apply timings (@vue-modules/vite-hmr module.md "Apply timings"). NOW_MS: a monotonic ms count read from /proc/uptime
# (CLOCK_BOOTTIME, 10 ms steps, no fork), so a wall-clock correction cannot bend a phase. One failed read sets
# CLOCK_FAILED and drops the apply's whole record (nothing printed or kept), since a later mark would otherwise
# give the next phase the missed one's time.
now_ms()
{
    local up
    read -r up _ 2> /dev/null < /proc/uptime && [[ "$up" =~ ^[0-9]+\.[0-9]{2}$ ]] || { CLOCK_FAILED=1; return 0; }
    NOW_MS=$((10#${up/./}0))
}

# `mark <phase>` adds the ms since the last mark.
mark()
{
    now_ms
    [[ $CLOCK_FAILED -eq 0 ]] || return 0
    TIMINGS+="${TIMINGS:+,}$1=$((NOW_MS - MARK_MS))"
    MARK_MS=$NOW_MS
}

# After a sent apply: the call as this script waited for it, and transport, that wait less the worker's `rpc=` (ssh,
# cli.sh and the worker around its rpc). Printed, and kept by apply id in runtime/temporary/hmr-apply-timings.log.
apply_timings()
{
    local rpc line
    mark apply
    [[ $CLOCK_FAILED -eq 0 ]] || { echo "hmr: apply $APPLY_ID timings not recorded: clock read failed"; return 0; }
    rpc=$(sed -n 's/^ *timings (ms):.* rpc=\([0-9]*\).*/\1/p' <<< "$CLI_OUT" | head -n 1)
    line="${TIMINGS//,/ } transport=$([[ -n "$rpc" ]] && echo $((${TIMINGS##*apply=} - rpc)) || echo '?') total=$((NOW_MS - APPLY_START_MS))"
    echo "hmr: apply $APPLY_ID timings (ms): $line"
    echo "$(date -u +%FT%TZ) $APPLY_ID $line" >> "$SOURCE/runtime/temporary/hmr-apply-timings.log" || true
}

remote_sh()
{
    ssh -o BatchMode=yes -o ConnectTimeout=15 "codepad@$1" "$2"
}

# A start goes on only once vite-hmr reports itself stopped; otherwise one message says why, the status in it.
require_stopped()
{
    local active="$1" rc=0
    REMOTE_STATUS="$(remote_cli "$HOST" "$PROJECT" vite-hmr status 2>&1)" || rc=$?
    if [[ "$REMOTE_STATUS" == *"vite-hmr: stopped"* ]]
    then
        return 0
    fi
    [[ $rc -eq 0 ]] || fail "the status of vite-hmr on $HOST could not be read (exit $rc); nothing uploaded${REMOTE_STATUS:+: ${REMOTE_STATUS//$'\n'/; }}"
    fail "$active (nothing uploaded): $HINT${REMOTE_STATUS:+; its status: ${REMOTE_STATUS//$'\n'/; }}"
}

# The EXIT trap while a start's upload is not yet the worker's: removes it, and tells a failure no message told,
# saying the upload is removed only when the removal command succeeded.
upload_abandoned()
{
    local rc=$? left="the upload removed"
    remote_sh "$HOST" "$CLEAN_CMD" > /dev/null 2>&1 || left="the upload may remain at $HOST:$UPLOAD"
    if [[ $rc -ne 0 && "${SAID:-0}" -ne 1 ]]
    then
        echo "hmr: the upload to $HOST failed (exit $rc); nothing started, $left" >&2
    fi
}

# The worker's start: its answer when it gave the activation link, else one message by how the call ended. Pitfall: a
# connection lost (ssh exit 255) after the request left proves nothing about the start, which may still go on there.
start_cli()
{
    local rc=0
    CLI_OUT="$(remote_cli "$HOST" "$PROJECT" vite-hmr start "$@" 2>&1)" || rc=$?
    if [[ $rc -eq 0 ]] && grep -q '^enable: ' <<< "$CLI_OUT"
    then
        printf '%s\n' "$CLI_OUT"
        return 0
    fi
    [[ $rc -ne 255 ]] || fail "the connection to $HOST ended before the start answered (exit 255${CLI_OUT:+: ${CLI_OUT//$'\n'/; }}); it may still be starting there: run \`bash @boilerplate/tooling/cli.sh vite-hmr status\` in $PROJECT"
    [[ -n "$CLI_OUT" ]] || fail "the start on $HOST failed without an answer (exit $rc)"
    [[ $rc -ne 0 ]] || fail "the start on $HOST answered without an activation link: $CLI_OUT"
    fail "the start on $HOST failed (exit $rc): $CLI_OUT"
}

# What the deployment composes, asked of an older framework (its status does not say "starts: from uploaded sources"):
# "framework-only", "application" or "undetermined". Read-only; only exit 0 with exactly one token line counts.
composition()
{
    local out code
    # shellcheck disable=SC2016
    code='"hmr-composition:" + ((ß.REPOSITORIES || [ß.CWD]).some((r) => process.getBuiltinModule("node:fs").readdirSync(r, { withFileTypes: true }).some((d) => !d.isFile() && /^[^@].*-(general|loaders|modules)$/.test(d.name))) ? "application" : "framework-only")'
    out="$(remote_cli "$1" "$2" eval "$code" 2> /dev/null)" || { echo undetermined; return; }
    case "$(grep '^hmr-composition:' <<< "$out" || true)" in
        hmr-composition:framework-only) echo framework-only ;;
        hmr-composition:application) echo application ;;
        *) echo undetermined ;;
    esac
}

# A string field of the remote session record (state.json), empty when it cannot be read.
state_field()
{
    sed -n 's/^ *"'"$2"'": "\([^"]*\)",\{0,1\}$/\1/p' <<< "$1"
}

remote_state()
{
    local cmd
    printf -v cmd 'cat %q' "$2/runtime/temporary/hmr/state.json"
    remote_sh "$1" "$cmd" 2> /dev/null || true
}

# Older framework only: whether the session this checkout started is the one recorded now. Best effort (see the head).
legacy_same()
{
    local state
    state="$(remote_state "$HOST" "$PROJECT")"
    [[ "$(state_field "$state" session)" == "$SESSION_ID" && "$(state_field "$state" startedAt)" == "$STARTED_AT" ]]
}

# The overlay below <base>/src.
sync_overlay()
{
    local host="$1" base="$2" buildname="$3"
    local remote_src="$base/src"
    local -a paths=()
    local coll mod dir rel

    # Collect the frontend vue directories and the channel handler directories (socket/ and <build>.socket/ are
    # ChannelIO's deprecated names, still loaded) across all *-modules collections (following @* symlinks). The
    # channel handlers are served by the session's HMR backend thread, which loads them over the handlers of the tree
    # it runs from; their imports resolve in that tree (an application module's: the uploaded sources; a framework
    # module's: as deployed).
    for coll in "$SOURCE"/*-modules
    do
        [[ -d "$coll" ]] || continue
        for mod in "$coll"/*
        do
            [[ -d "$mod" ]] || continue
            for dir in "$mod/vue" "$mod/$buildname.vue" "$mod"/vue@* "$mod/socket" "$mod/$buildname.socket" "$mod/channel" "$mod/$buildname.channel" "$mod"/channel@*
            do
                [[ -d "$dir" ]] || continue
                rel="${dir#"$SOURCE"/}"
                paths+=("$rel")
            done
        done
    done

    [[ ${#paths[@]} -gt 0 ]] || fail "no frontend directories found for build '$buildname' under $SOURCE"

    local mkdir_cmd
    printf -v mkdir_cmd 'mkdir -p %q' "$remote_src"
    ssh -o BatchMode=yes -o ConnectTimeout=15 "codepad@$host" "$mkdir_cmd"
    # --relative preserves <collection>/<module>/<dir> under remote_src; -L follows @*-modules symlinks.
    (
        cd -- "$SOURCE"
        rsync -rlptL --checksum --delete --relative --exclude='node_modules' -- "${paths[@]}" "codepad@$host:$remote_src/"
    )
    # Prune any stale <collection>/<module>/<dir> removed from the authoring checkout since the last sync.
    local prune_cmd rel_arg
    printf -v prune_cmd 'bash -s -- %q' "$remote_src"
    for rel_arg in "${paths[@]}"
    do
        printf -v prune_cmd '%s %q' "$prune_cmd" "$rel_arg"
    done
    ssh -o BatchMode=yes -o ConnectTimeout=15 "codepad@$host" "$prune_cmd" <<'PRUNE'
set -Eeuo pipefail
root="$1"
shift
declare -A keep=()
: > "$root/.hmr-dirs.txt"
for rel in "$@"
do
    if [[ -n "$rel" ]]
    then
        keep["$rel"]=1
        printf '%s\n' "$rel" >> "$root/.hmr-dirs.txt"
    fi
done
shopt -s nullglob
for dir in "$root"/*/*/*
do
    [[ -d "$dir" ]] || continue
    rel="${dir#"$root"/}"
    if [[ -z "${keep[$rel]+x}" ]]
    then
        rm -rf -- "$dir"
    fi
done
PRUNE
    echo "hmr: synced ${#paths[@]} frontend director(y/ies) to $host:$remote_src"
}

# Every channel handler directory of every role, relative to $SOURCE: the upload the backend checks whole against
# the manifest (@fastify-modules/channelio/include/handlerScan.mjs HANDLER_DIR is the same list).
handler_dirs()
{
    local coll mod dir
    for coll in "$SOURCE"/*-modules
    do
        [[ -d "$coll" ]] || continue
        for mod in "$coll"/*
        do
            [[ -d "$mod" ]] || continue
            for dir in "$mod/socket" "$mod"/*.socket "$mod/channel" "$mod"/*.channel "$mod"/channel@*
            do
                if [[ -d "$dir" ]]
                then
                    printf '%s\n' "${dir#"$SOURCE"/}"
                fi
            done
        done
    done
}

# The apply manifest: sha256 of every uploaded handler file, then of every code file the dependency check compares.
# Twin rule with @vue-modules/vite-hmr/include/dependencies.mjs (file set and skipped directories): change both.
# Every step returns on failure (errexit is off inside the caller's `||` list): a manifest cut short would read as
# removed files, so it fails the apply instead.
apply_manifest()
{
    local -a colls=()
    local coll
    for coll in "$SOURCE"/@boilerplate "$SOURCE"/*-modules "$SOURCE"/*-general "$SOURCE"/*-loaders
    do
        [[ -d "$coll" ]] && colls+=("${coll#"$SOURCE"/}")
    done
    cd -- "$SOURCE" || return
    echo "# handlers"
    if [[ $# -gt 0 ]]
    then
        find -L "$@" -mindepth 1 -maxdepth 1 -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum || return
    fi
    echo "# dependencies"
    code_files "${colls[@]}" | LC_ALL=C sort -z | xargs -0 -r sha256sum || return
    # Header only: the application collections were uploaded whole to the session's sources folder (upload_sources).
    echo "# sources"
}

# The dependency check's code files below the given collections, NUL-separated, relative to $SOURCE.
code_files()
{
    (
        cd -- "$SOURCE"
        find -L "$@" -type d \( -name node_modules -o -name '.*' -o -name socket -o -name '*.socket' -o -name channel -o -name '*.channel' \
            -o -name 'channel@*' -o -name vue -o -name '*.vue' -o -name 'vue@*' -o -name 'selftest*' \) -prune \
            -o -type f \( -name '*.mjs' -o -name '*.js' -o -name '*.cjs' -o -name '*.json' \) -print0
    )
}

# The application collections (no `@` prefix) whole, links followed and node_modules left out, into
# <base>/sources/ (at the start: the upload's): the tree the backend's next source generation is copied from with one
# rsync (@vue-modules/vite-hmr include/sourceGenerations.mjs). Decision: one folder kept for the session, synced as the
# checkout's root with only the application collections included and --delete --delete-excluded, so it holds exactly
# those collections: an apply sends only what changed, and removals (a whole collection, a folder replaced by a file)
# are rsync's own work. It runs for the start and for every apply, also when the checkout holds no application collection (the folder
# is then emptied, and the backend's validation refuses the empty root): no apply skips source staging.
upload_sources()
{
    local host="$1" remote_sources="$2" coll
    local -a filters=(--exclude='node_modules')
    for coll in "$SOURCE"/*-modules "$SOURCE"/*-general "$SOURCE"/*-loaders
    do
        [[ -d "$coll" && "$(basename -- "$coll")" != @* ]] && filters+=(--include="/${coll#"$SOURCE"/}/")
    done
    (cd -- "$SOURCE" && rsync -rptL --checksum --delete --delete-excluded "${filters[@]}" --exclude='/*' -- ./ "codepad@$host:$remote_sources/")
}

# Uploads every handler directory into a fresh, empty incoming/<id>/ (so no transfer is skipped by size and mtime)
# and the application collections into the sources folder, then the manifest, last, and asks the backend to activate
# it (`vite-hmr apply <id> <session>`, the session from the arguments after the id; the backend releases the hold <id> once that apply has finished). Every step returns on failure, explicitly: errexit is
# off here (the caller runs this function in an `||` list), and no apply may follow a failed upload or manifest.
apply_handlers()
{
    local host="$1" project="$2" base="$3" id="$4"
    shift 4
    local remote_in="$base/incoming/$id" remote_sources="$base/sources" cmd manifest rc=0
    local -a dirs=()
    mapfile -t dirs < <(handler_dirs)
    printf -v cmd 'mkdir -p %q %q' "$remote_in" "$remote_sources"
    ssh -o BatchMode=yes -o ConnectTimeout=15 "codepad@$host" "$cmd" || return
    if [[ ${#dirs[@]} -gt 0 ]]
    then
        (
            cd -- "$SOURCE" && rsync -rptL --relative --exclude='node_modules' -- "${dirs[@]}" "codepad@$host:$remote_in/"
        ) || return
    fi
    mark handlerUpload
    upload_sources "$host" "$remote_sources" || return
    mark sourceUpload
    # Written whole locally first: only a manifest whose every step succeeded is sent.
    manifest=$(mktemp) || return
    (apply_manifest "${dirs[@]}") > "$manifest" || rc=$?
    if [[ $rc -eq 0 ]]
    then
        printf -v cmd 'cat > %q' "$remote_in/.hmr-manifest.txt"
        ssh -o BatchMode=yes -o ConnectTimeout=15 "codepad@$host" "$cmd" < "$manifest" || rc=$?
    fi
    rm -f -- "$manifest"
    [[ $rc -eq 0 ]] || { echo "hmr: the apply manifest could not be written (exit $rc); nothing applied" >&2; return "$rc"; }
    # Decision: the shell's phases stay in its own record (apply_timings), never sent with the apply call: the call's
    # own end is still to be sampled, and a failed sample there must leave no shell phase in the worker's report.
    mark manifest
    # From here the backend owns the hold: it releases it when its staging has finished, so neither a timeout of this
    # call nor this script's exit may release it (the trap set by the apply command is dropped).
    trap - EXIT
    APPLY_SENT=1
    run_cli "$host" "$project" vite-hmr apply "$id" "$@"
}

load_session()
{
    [[ -f "$SESSION_FILE" ]] || fail "no active HMR session ($SESSION_FILE missing — run 'hmr.sh start ...' first)"
    # A file an older hmr.sh wrote names no session: applies are refused, restart, status and stop act as ever.
    SESSION_ID=""
    BASE=""
    LEGACY=0
    STARTED_AT=""
    # shellcheck disable=SC1090
    source "$SESSION_FILE"
}

CMD="${1:-}"
shift || true

case "$CMD" in
    start)
        [[ $# -ge 2 ]] || fail "usage: hmr.sh start <deployment> <buildname> [lang] [--port 8443] [--ttl 120]"
        ENV_NAME="$1"
        BUILDNAME="$2"
        shift 2
        resolve_target "$ENV_NAME"

        # Check remote status before syncing or touching the local session file so a refused start
        # cannot clobber an already-active HMR session or its overlay.
        require_stopped "vite-hmr is already active on $HOST"

        SESSION_ID=""
        STARTED_AT=""
        LEGACY=0
        if [[ "$REMOTE_STATUS" == *"starts: from uploaded sources"* ]]
        then
            SESSION_ID="$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')"
            BASE="$PROJECT/runtime/temporary/hmr/$BUILDNAME/session-$SESSION_ID"
            UPLOAD="$PROJECT/runtime/temporary/hmr-uploads/$SESSION_ID"
            printf -v CLEAN_CMD 'rm -rf -- %q' "$UPLOAD"
            trap upload_abandoned EXIT
            sync_overlay "$HOST" "$UPLOAD" "$BUILDNAME"
            printf -v MKDIR_CMD 'mkdir -p %q' "$UPLOAD/sources"
            remote_sh "$HOST" "$MKDIR_CMD"
            upload_sources "$HOST" "$UPLOAD/sources"
            # From here the worker owns the upload: it claims it. A start that refuses or fails before the launch removes
            # no upload but at most its own; one it left unclaimed goes with the first launched start after 24 h, a
            # claimed one with the next start's cleanup or the stop.
            trap - EXIT
            start_cli "$BUILDNAME" "$@" --upload "$SESSION_ID"
        else
            case "$(composition "$HOST" "$PROJECT")" in
                framework-only) ;;
                application) fail "the framework on $HOST cannot start from uploaded sources; deploy it first (nothing uploaded)" ;;
                *) fail "the framework on $HOST cannot start from uploaded sources and what it composes could not be determined; deploy the framework first (nothing uploaded)" ;;
            esac
            LEGACY=1
            BASE="$PROJECT/runtime/temporary/hmr/$BUILDNAME"
            # Asked again directly before the shared overlay is written: the question above took time.
            require_stopped "vite-hmr became active on $HOST meanwhile"
            sync_overlay "$HOST" "$BASE" "$BUILDNAME"
            start_cli "$BUILDNAME" "$@"
            echo "backend runs from: the deployed tree (this deployment's framework predates uploaded sources; it composes no application collection)"
            echo "hmr: limit: applies here are not bound to this session; a session replaced after hmr.sh's comparison can get this checkout's hold, files, handlers and a full reload. Remedy: deploy the framework."
            # The record may already be a successor's: it is this start's only when it carries the link this start printed.
            STATE="$(remote_state "$HOST" "$PROJECT")"
            ENABLE="$(sed -n 's/^enable: //p' <<< "$CLI_OUT")"
            if [[ -n "$ENABLE" && "$(state_field "$STATE" enableUrl)" == "$ENABLE" ]]
            then
                SESSION_ID="$(state_field "$STATE" session)"
                STARTED_AT="$(state_field "$STATE" startedAt)"
            fi
        fi

        mkdir -p "$(dirname -- "$SESSION_FILE")"
        {
            printf 'ENV_NAME=%q\n' "$ENV_NAME"
            printf 'HOST=%q\n' "$HOST"
            printf 'PROJECT=%q\n' "$PROJECT"
            printf 'BUILDNAME=%q\n' "$BUILDNAME"
            printf 'SESSION_ID=%q\n' "$SESSION_ID"
            printf 'BASE=%q\n' "$BASE"
            printf 'LEGACY=%q\n' "$LEGACY"
            printf 'STARTED_AT=%q\n' "$STARTED_AT"
        } > "$SESSION_FILE"
        ;;
    apply)
        load_session
        REBUILD=0
        [[ "${1:-}" == "--rebuild" ]] && REBUILD=1
        [[ -n "$SESSION_ID" && -n "$BASE" ]] || fail "this checkout's session file does not name its session, so nothing is applied: stop the session (hmr.sh stop) or let it expire, then run hmr.sh start"
        # The session goes with every command that acts on one; an older framework does not take it.
        NAMED=("$SESSION_ID")
        [[ "$LEGACY" -eq 0 ]] || NAMED=()
        NOT_HELD="this checkout's session has ended and another one runs, or none: nothing was held, uploaded or reloaded; $HINT"
        [[ "$LEGACY" -eq 0 ]] || legacy_same || fail "$NOT_HELD"
        # Browser updates wait from before the sync until the backend answered the apply (AC: the update is released
        # only once the replaced channels are ready). The backend releases the hold when its apply has finished; the trap
        # releases it only if the sync or upload fails before the apply is sent, and the vite-hmr thread lets an abandoned
        # hold expire (a new hold is still refused while the backend runs an apply).
        APPLY_ID="$(date -u +%Y%m%dT%H%M%S)-$(od -An -N4 -tx4 /dev/urandom | tr -d ' ')"
        TIMINGS=""
        CLOCK_FAILED=0
        NOW_MS=0
        now_ms
        MARK_MS=$NOW_MS
        APPLY_START_MS=$NOW_MS
        if ! run_cli "$HOST" "$PROJECT" vite-hmr hold "$APPLY_ID" "${NAMED[@]}"
        then
            [[ "$CLI_OUT" != *"session mismatch"* ]] || fail "$NOT_HELD"
            fail "could not hold browser updates: another apply is in flight in this session, or no session runs (see above); nothing uploaded"
        fi
        mark hold
        trap 'remote_cli "$HOST" "$PROJECT" vite-hmr release "$APPLY_ID" "${NAMED[@]}" > /dev/null 2>&1 || true' EXIT
        sync_overlay "$HOST" "$BASE" "$BUILDNAME"
        mark overlay
        APPLIED=0
        APPLY_SENT=0
        CLI_OUT=""
        apply_handlers "$HOST" "$PROJECT" "$BASE" "$APPLY_ID" "${NAMED[@]}" || APPLIED=$?
        [[ $APPLY_SENT -eq 0 ]] || apply_timings
        # What to say about the apply, by how far it got (empty: it committed); ENDED when its session has.
        APPLY_TEXT=""
        ENDED=0
        if [[ $APPLIED -ne 0 ]]
        then
            APPLY_TEXT="channel handler apply did not commit (see above); the frontend sync stands"
            if [[ $APPLY_SENT -eq 1 && "$CLI_OUT" == *"session mismatch"* ]]
            then
                ENDED=1
                APPLY_TEXT="this checkout's session ended during the apply: its hold ended with it; the upload went only to $BASE, which no session reads and the next start or stop removes; the running session got no hold, file, handler or reload"
            elif [[ $APPLY_SENT -eq 1 && "$CLI_OUT" == *"not confirmed"* ]]
            then
                APPLY_TEXT="the apply is not confirmed (see above); the upload is in $BASE; when this checkout's session has ended, $HINT"
            fi
        fi
        REBUILD_TEXT=""
        if [[ $REBUILD -eq 1 ]]
        then
            if [[ "$LEGACY" -ne 0 ]] && ! legacy_same
            then
                ENDED=1
                REBUILD_TEXT="this checkout's session has ended since: no rebuild was sent"
                [[ -n "$APPLY_TEXT" ]] || REBUILD_TEXT="the apply committed; $REBUILD_TEXT"
            elif ! run_cli "$HOST" "$PROJECT" vite-hmr rebuild "${NAMED[@]}"
            then
                REBUILD_TEXT="the rebuild failed (see above)"
                if [[ "$CLI_OUT" == *"session mismatch"* ]]
                then
                    ENDED=1
                    REBUILD_TEXT="the rebuild was refused too"
                    [[ -n "$APPLY_TEXT" ]] || REBUILD_TEXT="the apply committed in this checkout's session, which ended before the rebuild; no reload was sent to the running session"
                fi
            fi
        fi
        MESSAGE="$APPLY_TEXT${APPLY_TEXT:+${REBUILD_TEXT:+; }}$REBUILD_TEXT"
        [[ $ENDED -eq 0 ]] || MESSAGE="$MESSAGE; $HINT"
        [[ -z "$MESSAGE" ]] || fail "$MESSAGE"
        ;;
    restart)
        load_session
        # The only way the session backend restarts (an apply never does). The remote line reports the backend's own
        # time from its stop to ready; this one the whole command, ssh included, which is what the developer waits for.
        STARTED_MS=$(date +%s%3N)
        RESTARTED=0
        remote_cli "$HOST" "$PROJECT" vite-hmr restart || RESTARTED=$?
        TOOK_MS=$(($(date +%s%3N) - STARTED_MS))
        printf 'hmr: restart command took %d.%d s\n' $((TOOK_MS / 1000)) $((TOOK_MS % 1000 / 100))
        [[ $RESTARTED -eq 0 ]] || fail "restart failed (see above)"
        ;;
    status)
        load_session
        remote_cli "$HOST" "$PROJECT" vite-hmr status
        ;;
    stop)
        load_session
        remote_cli "$HOST" "$PROJECT" vite-hmr stop
        rm -f -- "$SESSION_FILE"
        ;;
    *)
        fail "usage: hmr.sh <start|apply|restart|status|stop> ..."
        ;;
esac
