#!/bin/bash
## The golden copy of a stage host: a static, never started copy of the base instance's data, which every dynamic
## instance (stage-instance.sh) copies its database from and reads its document files through.
##   stage-golden.sh make --cold [<base>]   from the STOPPED base instance: its MongoDB files are copied as they
##                                          lie. The data refresh calls this while the service is down.
##   stage-golden.sh make --live [<base>]   from the RUNNING base instance, without touching it: mongodump over
##                                          its socket, restored into a new store. Not one point in time (a
##                                          standalone mongod has no oplog to dump with); for a first copy or a
##                                          host that must not stop.
##   stage-golden.sh identity               the current version's identity.json
##   stage-golden.sh verify                 recompute the content hash of the current version
##   stage-golden.sh prune                  remove superseded versions no instance uses, older than a day
## A version is $STAGE_GOLDEN_ROOT/v-<UTC stamp>/ (stage-instance-lib.sh), built aside and published by an atomic
## swap of `current`, so an instance being created never meets a partial copy:
##   mongodb/data     a WiredTiger store a fresh mongod opens, shut down cleanly, WITHOUT MongoDB users: each
##                    instance creates its own credential, and no secret of the base is in the copy
##   document-files   datastore/database/document-files; unchanged files are hard links into the previous version
##   instance/        what binds an instance to this data and is not a secret: the config files named in
##                    STAGE_GOLDEN_CONFIG (db-ipconfig.json: the node identity ids are minted under) and the .env
##                    keys in STAGE_GOLDEN_ENV (HEXHASH_HOSTNAME: the id namespace)
##   identity.json    source, method, time, versions, sizes and a content hash (verify recomputes it)
## Decision: the temporary mongod that strips the users (cold) or receives the restore (live) runs here, as root,
## on the copy, with a socket under /run and no TCP listener. It never opens the base instance's files.
## Run as root on the stage host. Exit codes: 0 done, 1 failure, 2 usage.
set -euo pipefail
TOOLING=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
source "$TOOLING/stage-instance-lib.sh"
STAGE_GOLDEN_CONFIG=${STAGE_GOLDEN_CONFIG:-db-ipconfig.json}
STAGE_GOLDEN_ENV=${STAGE_GOLDEN_ENV:-HEXHASH_HOSTNAME}
MONGOD=${STAGE_MONGOD:-mongod}
MONGOSH=${STAGE_MONGOSH:-mongosh}
verb=${1:-}; [ -n "$verb" ] || { sed -n '2,12p' "${BASH_SOURCE[0]}" | sed 's/^## \{0,1\}//' >&2; exit 2; }
shift
as_owner() { if [ "$(id -u)" -eq 0 ]; then runuser -u "$STAGE_USER" -- "$@"; else "$@"; fi; }
content_hash() { (cd "$1" && find mongodb document-files -type f -print0 2> /dev/null | LC_ALL=C sort -z | xargs -0 -r sha256sum | sha256sum | cut -d' ' -f1); }

temp_pid=""
temp_run=""
dump_run=""
build=""
cleanup()
{
    if [ -n "$temp_pid" ] && kill -0 "$temp_pid" 2> /dev/null; then kill -TERM "$temp_pid" 2> /dev/null || true; wait "$temp_pid" 2> /dev/null || true; fi
    [ -z "$temp_run" ] || rm -rf "$temp_run"
    [ -z "$dump_run" ] || rm -rf "$dump_run"
    [ -z "$build" ] || rm -rf "$build"
}

## A mongod on the copy only: no authorization (there are no users to ask for), socket only.
temp_start()
{
    temp_run=$(mktemp -d /run/stage-golden.XXXXXX)
    ## The open-file limit of the instance's own start (mongodb/runtime.sh): a store holds one file per
    ## collection and index, and with the shell's default 1024 WiredTiger aborts the daemon mid-restore.
    ulimit -n "${MONGODB_NOFILE_LIMIT:-64000}" || die "cannot raise the open-file limit for the temporary mongod"
    GLIBC_TUNABLES="${GLIBC_TUNABLES:+$GLIBC_TUNABLES:}glibc.pthread.rseq=0" "$MONGOD" --dbpath "$1" --bind_ip "$temp_run/m.sock" --nounixsocket --wiredTigerCacheSizeGB 1 --logpath "$temp_run/mongod.log" > /dev/null &
    temp_pid=$!
    temp_uri="mongodb://$(printf '%s' "$temp_run/m.sock" | sed 's|/|%2F|g')"
    local tries=0
    until "$MONGOSH" --quiet "$temp_uri" --eval 'quit(db.runCommand({ ping: 1 }).ok === 1 ? 0 : 1)' > /dev/null 2>&1
    do
        kill -0 "$temp_pid" 2> /dev/null || { tail -n 20 "$temp_run/mongod.log" >&2; die "the temporary mongod exited before it answered"; }
        tries=$((tries + 1)); [ "$tries" -lt 300 ] || die "the temporary mongod did not answer within 60 s"
        sleep 0.2
    done
}

temp_stop()
{
    "$MONGOSH" --quiet "$temp_uri" --eval 'try { db.getSiblingDB("admin").shutdownServer(); } catch (e) { }' > /dev/null 2>&1 || true
    wait "$temp_pid" || die "the temporary mongod did not shut down cleanly: the copy is not published"
    temp_pid=""
    rm -rf "$temp_run"; temp_run=""
}

make()
{
    local mode=${1:-} base root previous stamp databases uri_file file key
    case "$mode" in --cold|--live) ;; *) die "make takes --cold (base stopped) or --live (base running)" 2 ;; esac
    [ -z "${2:-}" ] || export STAGE_BASE=$2
    need_root
    base=$(stage_base); root=$(stage_golden_root)
    mkdir -p "$root"; chmod 700 "$root"
    exec 5> "$root/.lock"
    flock -n 5 || die "another stage-golden.sh make is running"
    previous=$(readlink "$root/current" 2> /dev/null || true)
    stamp=$(date -u +%Y%m%dT%H%M%SZ)
    build=$(mktemp -d "$root/.build-XXXXXX")
    trap cleanup EXIT
    mkdir -p "$build/mongodb" "$build/instance/config"
    if [ "$mode" = --cold ]
    then
        ## The application lock is what the starter holds for its whole life: taking it proves nothing has the
        ## store open, and keeps a start from opening it during the copy.
        exec 4> "$base/runtime/processes/application.lock"
        flock -n 4 || die "the base instance $base is running (application.lock is held): --cold needs it stopped, --live does not"
        cp -a "$base/datastore/mongodb/data" "$build/mongodb/data"
        temp_start "$build/mongodb/data"
        "$MONGOSH" --quiet "$temp_uri" --eval 'const a = db.getSiblingDB("admin"); a.dropAllUsers(); a.dropAllRoles();' > /dev/null || die "could not remove the MongoDB users from the copy"
    else
        [ -S "$base/runtime/processes/mongodb/mongod.sock" ] || die "the base instance's MongoDB socket is missing: is it running? (--cold copies a stopped one)"
        mkdir "$build/mongodb/data"
        temp_start "$build/mongodb/data"
        ## The base's credential goes to mongodump in a private config file, never on a command line.
        dump_run=$(mktemp -d /run/stage-golden-dump.XXXXXX)
        [ "$(id -u)" -ne 0 ] || chown "$STAGE_USER" "$dump_run"
        uri_file=$dump_run/uri.yaml
        as_owner node -e 'const fs = require("fs"); const c = JSON.parse(fs.readFileSync(process.argv[1] + "/secrets/mongodb-credentials.json", "utf8")); fs.writeFileSync(process.argv[2], "uri: mongodb://" + c.user + ":" + c.password + "@" + encodeURIComponent(process.argv[1] + "/runtime/processes/mongodb/mongod.sock") + "/?authSource=admin\n", { mode: 0o600 });' "$base" "$uri_file"
        if ! as_owner mongodump --quiet --config="$uri_file" --archive 2> "$temp_run/dump.log" | mongorestore --uri="$temp_uri" --archive --nsExclude='admin.*' --nsExclude='config.*' > "$temp_run/restore.log" 2>&1
        then
            { tail -n 5 "$temp_run/dump.log"; grep -i 'failed' "$temp_run/restore.log" | tail -n 5; } | sed 's|//[^@]*@|//<credential>@|' >&2
            die "the dump of the base instance or its restore failed"
        fi
        grep -E 'document\(s\) restored' "$temp_run/restore.log" | sed 's/^[^\t]*\t/stage-golden: /'
        rm -rf "$dump_run"; dump_run=""
    fi
    databases=$("$MONGOSH" --quiet "$temp_uri" --eval 'print(db.adminCommand({ listDatabases: 1, nameOnly: true }).databases.length)' | tail -n 1)
    temp_stop
    if [ -d "$base/datastore/database/document-files" ]
    then
        rsync -a ${previous:+--link-dest="$root/$previous/document-files"} "$base/datastore/database/document-files/" "$build/document-files/"
    fi
    for file in $STAGE_GOLDEN_CONFIG; do if [ -f "$base/config/$file" ]; then cp -p "$base/config/$file" "$build/instance/config/$file"; fi; done
    : > "$build/instance/env"
    for key in $STAGE_GOLDEN_ENV; do if [ -f "$base/.env" ]; then grep -E "^(export +)?$key=" "$base/.env" >> "$build/instance/env" || true; fi; done
    printf '{\n    "source": "%s:%s",\n    "method": "%s",\n    "made": "%s",\n    "framework": "%s",\n    "application": "%s",\n    "mongod": "%s",\n    "databases": %s,\n    "mongodbBytes": %s,\n    "documentFiles": %s,\n    "documentBytes": %s,\n    "sha256": "%s"\n}\n' \
        "$(hostname)" "$base" "${mode#--}" "$(date -u +%FT%TZ)" "$(cat "$base/@boilerplate/version")" "$(cat "$base/version" 2> /dev/null || true)" "$("$MONGOD" --version | grep -oE 'v[0-9]+\.[0-9]+\.[0-9]+' | head -n 1)" \
        "${databases:-0}" "$(du -sb "$build/mongodb" | cut -f1)" "$(find "$build/document-files" -type f 2> /dev/null | wc -l)" "$( (du -sb "$build/document-files" 2> /dev/null || echo 0) | cut -f1)" "$(content_hash "$build")" > "$build/identity.json"
    chmod -R a-w "$build/mongodb" "$build/instance" "$build/identity.json"
    mv -T "$build" "$root/v-$stamp"; build=""
    chmod 755 "$root/v-$stamp"
    ln -sfn "v-$stamp" "$root/.current.new" && mv -T "$root/.current.new" "$root/current"
    trap - EXIT
    echo "stage-golden: v-$stamp is current under $root"
    cat "$root/v-$stamp/identity.json"
    prune
}

prune()
{
    local root current version used
    need_root
    root=$(stage_golden_root); current=$(readlink "$root/current" 2> /dev/null || true)
    used=$(for name in $(instance_names); do stage_instance_field "$(instance_root "$name")" golden; done)
    for version in "$root"/v-*
    do
        [ -d "$version" ] || continue
        [ "$(basename "$version")" != "$current" ] || continue
        if grep -qxF "$version" <<< "$used"; then continue; fi
        [ -n "$(find "$version" -maxdepth 0 -mmin +1440)" ] || continue
        chmod -R u+w "$version"; rm -rf --one-file-system -- "$version"
        echo "stage-golden: removed superseded $(basename "$version")"
    done
}

case "$verb" in
    make) make "$@" ;;
    identity) cat "$(stage_golden_current)/identity.json" ;;
    verify)
        current=$(stage_golden_current)
        recorded=$(sed -n 's/.*"sha256": "\([a-f0-9]*\)".*/\1/p' "$current/identity.json")
        [ "$(content_hash "$current")" = "$recorded" ] || die "the golden copy $current no longer matches its identity ($recorded)"
        echo "stage-golden: $current matches $recorded"
        ;;
    prune) prune ;;
    *) die "unknown verb $verb" 2 ;;
esac
