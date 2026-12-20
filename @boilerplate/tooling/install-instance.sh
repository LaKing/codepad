#!/bin/bash

# =============================================================================
# install-instance.sh — install, update or repair one application instance
# =============================================================================
#
# An application container holds ONE read-only image — the composed framework
# plus application tree the host rsynced in, owned by an unmapped UID so it
# reads as `nobody` and nothing inside the container can write to it:
#
#   /srv/<app>@v4-devel        the image (this script lives inside it)
#   /srv/<app>-prod            the production instance
#   /srv/<app>-devel           a second instance, and so on
#
# Every instance is a COPY of the image. The first one is production on 443;
# the rest default to development on the 8443 ladder. Run it from the image:
#
#   cd /srv/<app>@v4-devel
#   bash @boilerplate/tooling/install-instance.sh            # -> <app>-prod
#   bash @boilerplate/tooling/install-instance.sh devel      # -> <app>-devel
#
# ONE PATH, NOT TWO. A first install, an update and a repair of a half-finished
# or damaged instance all run exactly the same steps, because the state a broken
# instance is in is not knowable in advance and a script that refuses to touch it
# is a script that cannot fix it. Every step is written to CONVERGE:
#
#   the copy      rsync — resumes an interrupted one, replaces a corrupted one
#   ownership     chown -R every run, so a root-owned failure heals
#   the build     index/ dropped every run, so a stale bundle cannot survive
#   .env          created when missing, COMPLETED when partial, never rewritten
#   the unit      install.sh every run — it is idempotent and rewrites the unit
#
# What it will not do is destroy data. See classify_target().

set -euo pipefail
shopt -s nullglob

RUNTIME_USER=codepad
IMAGE="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"

# -----------------------------------------------------------------------------
# What the image owns, and what it must never touch
# -----------------------------------------------------------------------------
#
# Instance-owned runtime and datastore content is preserved; image-owned source
# is replaced. Named frontend output is invalidated so the builder regenerates it.

PRESERVE=(
    database mongodb dump maildir
    config secrets cert runtime datastore .env
    assistant-personality claude-code
    user uploads static invoice promo local migrate
)

# Present in the image, never copied into an instance.
SKIP=(
    var .git .claude workspace TODO
)

# What the copy never opens, declared ONCE and consumed by both `copy_image`
# (as root-anchored rsync --exclude terms) and `require_readable` (as find
# -prune terms). They were two lists before, and the guard was therefore
# STRICTER than the copy it guards: it refused an install over `config/` (0700,
# OAuth and session secrets), `cert/localhost.key` (0600, the TLS private key),
# `mongodb/` (0700) and `var/*` — none of which rsync was ever going to read.
# The single remedy the refusal prints is a chmod, so the guard's only escape
# was to world-read a private key to satisfy a check for files that are skipped.
#
# PROTECT is deliberately NOT part of this. Its entries are, by construction,
# paths the image does NOT have — `classify_target` protects a target entry only
# where `[ -e "$IMAGE/$name" ]` is false — so none of them can ever be an image
# readability blocker. This guard also runs BEFORE `classify_target` populates
# it. Adding it would be a no-op that reads like a rule.
COPY_EXCLUDED=("${PRESERVE[@]}" "${SKIP[@]}")

# Copied, then removed from the target.
DROP=(
    index runtime/index
)

# What the image OWNS by shape. An entry matching one of these that the image no
# longer has is stale CODE, and stale code is not inert — `starter.sh` forks every
# root *.mjs and the module manager loads every `@*` / `*-modules` collection it
# finds. Those are removed. Anything else unrecognised is DATA as far as this
# script knows, and is left alone.
IMAGE_OWNED=(
    '@*' '*-modules' '*.mjs' '*.sh'
    version documentation branding fox-release index node_modules
)

fail()
{
    echo "install-instance: $*" >&2
    exit 1
}

# -----------------------------------------------------------------------------
# Arguments and defaults
# -----------------------------------------------------------------------------

INSTANCE="${1:-prod}"

case "$INSTANCE" in
    -*)                fail "an option is not an instance name, got '$INSTANCE'" ;;
    *[!A-Za-z0-9._-]*) fail "the instance name becomes a cookie name — [A-Za-z0-9._-] only, got '$INSTANCE'" ;;
esac

[ -f "$IMAGE/@boilerplate/starter.mjs" ] || fail "$IMAGE is not an image (no @boilerplate/starter.mjs)"

# /srv/d250.hu@v4-devel -> d250.hu.  The image keeps the `@` marker; instances
# use `-`, because an instance directory is a project root and the MongoDB
# provisioner refuses a project path containing `@` (it is the userinfo
# delimiter of the mongodb:// socket URI it builds).
IMAGE_NAME="$(basename "$IMAGE")"
APP="${IMAGE_NAME%@*}"
[ -n "$APP" ] && [ "$APP" != "$IMAGE_NAME" ] || fail "the image directory must be named <app>@<source>, got '$IMAGE_NAME'"

TARGET="$(dirname "$IMAGE")/$APP-$INSTANCE"

if [ "$INSTANCE" = "prod" ];
then
    SERVICE=project
    NODE_ENV_VALUE=production
    PUBLIC_PORT=443
else
    SERVICE="project-$INSTANCE"
    NODE_ENV_VALUE=development
    PUBLIC_PORT=""
fi

# The 8443 ladder: the lowest port no sibling instance has already claimed in
# its own .env. Read rather than assumed, so a port an operator edited by hand
# is honoured instead of handed to a second instance. This instance's OWN
# declaration wins over the ladder — re-running must not renumber it.
next_public_port()
{
    local candidate claimed sibling declared

    declared="$(sed -n 's/^SERVER_PORT=\([0-9]\{1,\}\)$/\1/p' "$TARGET/.env" 2>/dev/null | tail -1)"
    if [ -n "$declared" ];
    then
        echo "$declared"
        return 0
    fi

    for candidate in $(seq 8443 8499);
    do
        claimed=0
        for sibling in "$(dirname "$IMAGE")/$APP"-*/.env;
        do
            if [ "$sibling" != "$TARGET/.env" ] && grep -qE "^SERVER_PORT=$candidate\$" "$sibling" 2>/dev/null;
            then
                claimed=1
                break
            fi
        done
        if [ "$claimed" = "0" ];
        then
            echo "$candidate"
            return 0
        fi
    done
    fail "no free public port in 8443-8499 — declare SERVER_PORT in the instance's .env yourself"
}

[ "$(id -u)" = "0" ] || fail "must run as root — it chowns the copy and drives systemctl"

# -----------------------------------------------------------------------------
# The image must be readable before anything is copied
# -----------------------------------------------------------------------------
#
# The image is owned by an UNMAPPED uid — it reads as `nobody` in this
# container. Root's CAP_DAC_OVERRIDE does not extend to a file whose owner is
# outside the user namespace, so root here gets the OTHER permission bits and
# nothing more: a 0600 file or a 0700 directory in the image is unreadable to
# this script no matter who runs it.
#
# rsync reports that as one line per entry and exits 23 — hundreds of lines
# whose single cause is a umask on the machine that built the image. Say it
# once, up front, instead.
require_readable()
{
    local blocked path
    local prune=()

    # Judge exactly what the copy opens. Every excluded entry is pruned at the
    # image ROOT, mirroring `copy_image`'s root-anchored `--exclude "/$path"`:
    # a `config` deeper in the tree is still judged, because rsync would still
    # copy it.
    for path in "${COPY_EXCLUDED[@]}";
    do
        prune+=(-path "$IMAGE/$path" -prune -o)
    done

    # `2>/dev/null`, never `2>&1`: find's own "Permission denied" lines would
    # land in `blocked` and then print as if they were paths. Nothing is lost by
    # discarding them — an unreadable directory is matched and printed by
    # `! -perm -o+rx` on the entry itself, before find ever tries to descend.
    # `|| true` is load-bearing under `set -euo pipefail`: find exits non-zero
    # when it cannot DESCEND into a directory, which is precisely this script's
    # situation (an image owned by an unmapped uid, 0700 directories in it). The
    # pipeline's status then aborted the whole script before a single line was
    # printed — exit 1, no message, "the script returns empty output". Nothing is
    # hidden by tolerating it: the directory that denied the descent is itself
    # matched and printed by `! -perm -o+rx` before find ever tries to enter it.
    blocked="$(find "$IMAGE" ${prune[@]+"${prune[@]}"} \( -type d ! -perm -o+rx -o -type f ! -perm -o+r \) -print 2>/dev/null | head -5 || true)"

    if [ -n "$blocked" ];
    then
        echo "install-instance: the image is not fully readable from inside this container:" >&2
        while IFS= read -r path;
        do
            [ -n "$path" ] && echo "  $path" >&2
        done <<< "$blocked"
        echo "  ..." >&2
        echo "  The image is owned by an unmapped uid, so even root here only gets the" >&2
        echo "  OTHER permission bits. Anything mode 0600/0700 in it cannot be copied." >&2
        echo "  Only paths this install actually COPIES are listed: PRESERVE and SKIP" >&2
        echo "  entries (config/, cert/, mongodb/, var/, ...) are excluded from the copy" >&2
        echo "  and from this check, and must NOT be world-read to satisfy it." >&2
        echo "  Fix it where the image is written, on the container HOST — for the paths" >&2
        echo "  listed above, not the whole image:" >&2
        echo "    chmod -R a+rX $IMAGE/<path>" >&2
        echo "  and give the publishing rsync --chmod=Da+rx,Fa+r so it cannot recur." >&2
        echo "  (Not D755,F644: that strips the exec bit, and restart.sh / checkpoint.sh are" >&2
        echo "  run as ./restart.sh in an instance. The unit itself is safe either way —" >&2
        echo "  it starts /bin/bash @boilerplate/starter.sh.)" >&2
        exit 1
    fi
}

# -----------------------------------------------------------------------------
# Classify what is already in the target
# -----------------------------------------------------------------------------
#
# Three outcomes, and the asymmetry between them is deliberate:
#
#   preserved   durable data — excluded from the copy, so --delete cannot reach it
#   stale code  matches a shape the image owns but the image no longer has it:
#               removed, because a leftover collection or root .mjs is LOADED
#   unknown     everything else — protected and REPORTED, never deleted
#
# The last one is why a broken instance can be repaired rather than refused. A
# directory this script does not recognise might be an operator's scratch or it
# might be data a future framework version writes; either way, converging on the
# code while leaving it in place costs a stale directory, and the alternative
# costs someone their data.
PROTECT=()
REPORT_UNKNOWN=()
REPORT_STALE=()

classify_target()
{
    local entry name owned pattern

    [ -d "$TARGET" ] || return 0

    for entry in "$TARGET"/* "$TARGET"/.[!.]*;
    do
        name="$(basename "$entry")"

        printf '%s\n' "${PRESERVE[@]}" | grep -qxF "$name" && continue
        printf '%s\n' "${SKIP[@]}"     | grep -qxF "$name" && continue
        printf '%s\n' "${DROP[@]}"     | grep -qxF "$name" && continue
        [ -e "$IMAGE/$name" ] && continue

        owned=0
        for pattern in "${IMAGE_OWNED[@]}";
        do
            # shellcheck disable=SC2053 — the glob is the point
            if [[ "$name" == $pattern ]];
            then
                owned=1
                break
            fi
        done

        if [ "$owned" = "1" ];
        then
            REPORT_STALE+=("$name")
        else
            PROTECT+=("$name")
            REPORT_UNKNOWN+=("$name")
        fi
    done
}

# -----------------------------------------------------------------------------
# Copy
# -----------------------------------------------------------------------------

copy_image()
{
    local flags=(-a --delete --no-owner --no-group)
    local path

    for path in "${COPY_EXCLUDED[@]}" ${PROTECT[@]+"${PROTECT[@]}"};
    do
        flags+=(--exclude "/$path")
    done

    rsync "${flags[@]}" "$IMAGE/" "$TARGET/"
}

# -----------------------------------------------------------------------------
# Configuration — created when missing, completed when partial, never rewritten
# -----------------------------------------------------------------------------
#
# The operator's overrides live here and must survive every later run, so an
# existing key is never touched. A key that is ABSENT is appended: a half-written
# .env from an interrupted run converges instead of leaving the instance without
# a public port. The MongoDB budget is initialized separately in config/mongodb.json.
env_key()
{
    grep -qE "^$1=" "$TARGET/.env" 2>/dev/null
}

write_env()
{
    local created=0

    if [ ! -f "$TARGET/.env" ];
    then
        created=1
        cat > "$TARGET/.env" << 'EOF'
# Instance configuration — written by install-instance.sh, yours to edit.
# An existing line is never rewritten; a missing one is appended.
# NODE_ENV is deliberately absent: the run mode is the systemd unit's, and the
# framework captures it before this file is sourced.
EOF
    fi

    if ! env_key INSTANCE;
    then
        printf '\n# Cookie identity. Every browser-scoped name the framework sets is suffixed\n# with it, so instances on one hostname stay separate.\nINSTANCE=%s\n' "$INSTANCE" >> "$TARGET/.env"
    fi

    if ! env_key SERVER_PORT;
    then
        printf '\n# The public port. The only port an outside party must know; every thread\n# port is acquired by the master at boot.\nSERVER_PORT=%s\n' "$PUBLIC_PORT" >> "$TARGET/.env"
    fi

    "${NODE_BIN:-node}" "$TARGET/@installation-modules/mongodb/cache-config.mjs" "$TARGET" --init >/dev/null || return 1
    chown "$RUNTIME_USER:$RUNTIME_USER" "$TARGET/config" "$TARGET/config/mongodb.json"
    chmod 600 "$TARGET/config/mongodb.json"

    chown "$RUNTIME_USER:$RUNTIME_USER" "$TARGET/.env"
    chmod 600 "$TARGET/.env"

    if [ "$created" = "1" ];
    then
        echo "  wrote $TARGET/.env — review config/mongodb.json cacheSizeGB before this instance carries load"
    else
        echo "  kept  $TARGET/.env (existing values untouched; any missing key was appended)"
    fi
}

# -----------------------------------------------------------------------------
# Run
# -----------------------------------------------------------------------------

if [ -e "$TARGET" ] && [ ! -d "$TARGET" ];
then
    fail "$TARGET exists and is not a directory"
fi

require_readable
classify_target

[ -n "$PUBLIC_PORT" ] || PUBLIC_PORT="$(next_public_port)"

echo "install-instance: $APP-$INSTANCE"
echo "  image:    $IMAGE"
echo "  target:   $TARGET"
echo "  unit:     $SERVICE.service"
echo "  mode:     $NODE_ENV_VALUE"
echo "  port:     $PUBLIC_PORT"

if [ "${#REPORT_STALE[@]}" -gt 0 ];
then
    echo "  removing code the image no longer ships:"
    printf '    %s\n' "${REPORT_STALE[@]}"
fi

if [ "${#REPORT_UNKNOWN[@]}" -gt 0 ];
then
    echo "  leaving in place (not shipped by the image, not known to be disposable):"
    printf '    %s\n' "${REPORT_UNKNOWN[@]}"
fi

if systemctl is-active --quiet "$SERVICE.service"
then
    fail "stop $SERVICE.service before replacing its running code/build tree"
fi
mkdir -p "$TARGET"
copy_image

for path in "${DROP[@]}";
do
    rm -rf "${TARGET:?}/$path"
done

# The version topology, restored. `composed_version()` (and `ß.BUILD_VERSION`)
# decide framework-only vs application deployment by asking whether root
# `version` RESOLVES to `@boilerplate/version`. In this repository it is a
# symlink — but the image is published with `rsync -aL`, which materialises it,
# so an installed instance would see two distinct regular files with identical
# content and report `0.4.111.0.4.111`: a framework version dressed up as an
# application component that does not exist.
#
# Identical content is the proof that there is no separate application version,
# so restore the link. An application that genuinely has its own version has
# DIFFERENT content and is left exactly as the image shipped it.
if [ -f "$TARGET/version" ] && [ ! -L "$TARGET/version" ] && [ -f "$TARGET/@boilerplate/version" ] \
   && cmp -s "$TARGET/version" "$TARGET/@boilerplate/version";
then
    ln -sfn "@boilerplate/version" "$TARGET/version"
    echo "  version: restored the symlink to @boilerplate/version (no separate application version)"
fi

chown -R "$RUNTIME_USER:$RUNTIME_USER" "$TARGET"

write_env

cd "$TARGET/@boilerplate"
workingDirectory="$TARGET" service="$SERVICE" node_env="$NODE_ENV_VALUE" user="$RUNTIME_USER" bash install.sh

echo "install-instance: $APP-$INSTANCE ready on $PUBLIC_PORT ($SERVICE.service)"
echo "  follow it with: journalctl -u $SERVICE -f"

# Updates require the instance stopped before code/build replacement. The active
# service guard above copy_image preserves an active installation without mutation.
