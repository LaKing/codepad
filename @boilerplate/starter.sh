#!/bin/bash

## used by the project.service and the start.sh script
if [ "$(id -u)" == "0" ]; 
then 
	echo "The starter should not run as root"
	exit 1; # issue #003: fatal guard must exit non-zero
fi

if [ "$(whoami)" != "codepad" ]; 
then 
	echo "Only user codepad should run this file"
	exit 1; # issue #003: fatal guard must exit non-zero
fi

## One owner and one immutable log directory for this complete application start.
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/runtime.sh" || exit 1
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/core/shutdown-timing.sh" || exit 1
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/core/shutdown-runtime.sh" || exit 1
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/core/exit-codes.sh" || exit 1
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/core/launcher-exit.sh" || exit 1
## bp_wait_masters waits in exit order with `wait -n -p` (bash >= 5.1).
if (( BASH_VERSINFO[0] < 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] < 1) ))
then
    echo "Boilerplate starter Error: bash $BASH_VERSION is too old; the launcher needs bash 5.1 or newer" >&2
    exit 1
fi
bp_runtime_paths "$PWD" || exit 1
mkdir -p "$RUNTIME_PROCESSES" || exit 1
exec 8> "$RUNTIME_PROCESSES/application.lock"
flock -n 8 || { echo "Application already running in $BP_PROJECT_ROOT" >&2; exit 1; }

## Dependency leases, held SHARED for the life of this launcher (and inherited by
## the threads it forks): a dependency replacement takes the same files
## EXCLUSIVELY (@boilerplate/tooling/dependencies.mjs), so it cannot run under a
## live instance and no instance can start during one. The framework's lease
## covers every application linking that checkout without discovering them.
exec 9> "$RUNTIME_PROCESSES/dependencies.lock"
flock -s -n 9 || { echo "Boilerplate starter Error: dependencies of $BP_PROJECT_ROOT are being replaced (dependencies.lock held exclusively) — retry when the preparation has finished" >&2; exit 1; }
BP_FRAMEWORK_ROOT=$(realpath "$BP_PROJECT_ROOT/@boilerplate/..")
if [ "$BP_FRAMEWORK_ROOT" != "$(realpath "$BP_PROJECT_ROOT")" ]; then
  mkdir -p "$BP_FRAMEWORK_ROOT/runtime/processes" || exit 1
  exec 7> "$BP_FRAMEWORK_ROOT/runtime/processes/dependencies.lock"
  flock -s -n 7 || { echo "Boilerplate starter Error: framework dependencies in $BP_FRAMEWORK_ROOT are being replaced (dependencies.lock held exclusively) — retry when the preparation has finished" >&2; exit 1; }
fi
if [[ -e "$BP_PROJECT_ROOT/datastore/database-deletions/pending.ejson" ]]
then
    echo "Database deletion is pending. Resume database maintenance before starting the application." >&2
    exit 1
fi
if [[ "${1:-}" = --run-log ]]
then
    BP_RUN_LOG=$(node "$BP_RUNTIME_HELPER" run "$BP_PROJECT_ROOT" "${2:?run directory required}") || exit 1
    LOG="$BP_RUN_LOG/project.log"
    export BP_RUN_LOG LOG
    ## A reused run may hold an earlier boot's give-up records (starter.mjs,
    ## "Give-up record"). They are cleared here, before any master of this boot
    ## starts, because a master must never remove a sibling master's record.
    rm -f -- "$BP_RUN_LOG"/gave-up.*.list
    shift 2
else
    bp_runtime_start "$BP_PROJECT_ROOT" || exit 1
fi
STARTUP_LOG_DIRECTORY=$BP_RUN_LOG
exec > >(tee -a "$LOG") 2>&1
# The tee is a child of the launcher; bp_drain_log waits for it at exit (core/launcher-exit.sh).
BP_LOG_TEE_PID=$!

## The run mode of this instance is whatever STARTED it — see
## @boilerplate/unit-mode.sh. Captured before .env is sourced and re-asserted
## after, so .env stays the per-instance channel for everything else and
## re-modes nothing.
## The instance kind (BOILERPLATE_INSTANCE=ephemeral for a throwaway test
## instance, else deployment) is held the same way — see
## @boilerplate/instance-kind.sh — so .env cannot quiet a deployment.
source @boilerplate/unit-mode.sh
source @boilerplate/instance-kind.sh
bp_capture_unit_mode
bp_capture_instance_kind

# Load environment variables from .env file
if [[ -f .env ]]
then
    set -a
    . .env
    set +a
fi

bp_restore_unit_mode
bp_restore_instance_kind

: ${NODE_BIN:="/bin/node"}
## Ignore inherited editor VAR/LOG and .env runtime destinations.
BP_RUN_LOG=$STARTUP_LOG_DIRECTORY
LOG="$BP_RUN_LOG/project.log"
mkdir -p "$RUNTIME_ROOT"
export BP_RUN_LOG

if [ ! -f "$NODE_BIN" ]; then
  echo "Boilerplate starter Error: Node.js binary not found in the expected directory: $NODE_BIN"
  exit 1
fi

## One Node major per project (@boilerplate/node-version). A different running
## major is refused; NODE_ALLOW_MAJOR_MISMATCH=yes accepts it for ONE start.
NODE_PIN=$(tr -d '[:space:]' < "$BP_PROJECT_ROOT/@boilerplate/node-version")
NODE_MAJOR=$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')
if [ "$NODE_MAJOR" != "$NODE_PIN" ]; then
  if [ "${NODE_ALLOW_MAJOR_MISMATCH:-}" = "yes" ]; then
    echo "Boilerplate starter: NODE_BIN is Node $NODE_MAJOR, the project pins $NODE_PIN — accepted for this start only (NODE_ALLOW_MAJOR_MISMATCH)"
  else
    echo "Boilerplate starter Error: NODE_BIN ($NODE_BIN) is Node $NODE_MAJOR but the project pins major $NODE_PIN (@boilerplate/node-version); install it with @installation-modules/nodejs/nvm-install.sh and point NODE_BIN at it" >&2
    exit 1
  fi
fi

## Dependencies are PREPARED (npm ci from each module's lockfile) during
## installation or release preparation, never here. Refuse to boot on a
## missing or stale tree; no registry access happens at startup.
if ! "$NODE_BIN" "$BP_PROJECT_ROOT/@boilerplate/tooling/dependencies.mjs" verify; then
  echo "Boilerplate starter Error: prepared dependencies are missing or stale — run: bash @boilerplate/tooling/dependencies.sh install (with the application stopped)" >&2
  exit 1
fi

export LOG



## since the boilerplate is multi-starter multi-threaded, we will use this starter to start all the starter mjs files.
## should be called in the working directory PWD

## Version has one owner per component: @boilerplate/version is the framework's,
## root `version` is the application's — unless it IS the framework file (a
## symlink, i.e. the framework repo or a framework-only deployment), in which
## case there is no application component and the framework version stands alone.
## Same composition as ß.BUILD_VERSION; this script does not source lib.sh.
composed_version()
{
	local framework="" application=""
	framework="$(cat "$PWD/@boilerplate/version" 2>/dev/null)"
	if [ "$(realpath -- "$PWD/version" 2>/dev/null)" != "$(realpath -- "$PWD/@boilerplate/version" 2>/dev/null)" ];
	then
		application="$(cat "$PWD/version" 2>/dev/null)"
	fi
	if [ -n "$application" ];
	then
		echo "$framework:$application"
	else
		echo "$framework"
	fi
}

echo "STARTER $(composed_version)" >> "$LOG"

mkdir -p "$RUNTIME_PROCESSES/cli"
rm -fr "$RUNTIME_PROCESSES/cli/"*


mkdir -p "$RUNTIME_PROCESSES/sockets"
rm -fr "$RUNTIME_PROCESSES/sockets/"*.sock
chown -R codepad:codepad "$RUNTIME_PROCESSES/sockets"
chmod 755 "$RUNTIME_PROCESSES/sockets"

options="--preserve-symlinks --preserve-symlinks-main --trace-warnings"

## Fork only root .mjs files that are real application starters — i.e. that import
## the framework starter (issue #007). This keeps any future root-level scripts or
## configs outside the production boot scope.
STARTERS=""
for mjs in *.mjs
do
	# Match an actual IMPORT of the framework starter, not a bare mention of its path.
	if grep -Eq 'import.*@boilerplate/starter\.mjs' "$mjs" 2>/dev/null
	then
		STARTERS+="$mjs "
	fi
done

## Issue #002: a silent empty STARTERS (starter renamed / multi-line import / empty glob)
## would no-op both loops below and exit 0 — a total non-boot reported to systemd as success.
## Fail loud instead, the way #003 made the other fatal paths loud.
if [ -z "$STARTERS" ]
then
	echo "starter.sh: no root .mjs imports @boilerplate/starter.mjs — nothing to boot" >&2
	exit 1
fi

ARGS="${@:1}"
pids=""
MONGODB_PID=""
MONGODB_WATCH_PID=""

## MongoDB is a MODULE, and a module a project did not link is a feature it does not
## have — the same rule the loaders apply to every other @-collection. Sourcing it
## unconditionally made a database mandatory for every project: codepad4 links only
## certificates and nodejs, deliberately runs the file-storage session store and never
## opens a collection, yet `mongodb_start || exit 1` refused to boot it at all.
##
## The switch is PRESENCE OF THE MODULE — not an env var, not a flag, not a receipt.
## A project that needs a database links the module, so there is no state anyone can
## set wrong independently of what is actually installed, and nothing an automatic
## path could supply to turn a database off.
##
## BOTH branches announce themselves. A database that silently does not start is the
## one failure this must never hide, and "no line in the log" is how #002 hid a total
## non-boot: absence of output is not a report.
source "@boilerplate/datastore.sh" || exit 1
bp_datastore_check "$BP_PROJECT_ROOT" || exit 1

MONGODB_RUNTIME="@installation-modules/mongodb/runtime.sh"
if [ -f "$MONGODB_RUNTIME" ]
then
	source "$MONGODB_RUNTIME"
	MONGODB_ENABLED=1
else
	echo "starter.sh: @installation-modules/mongodb is not linked — booting with no project database"
	MONGODB_ENABLED=""
fi

shutdown_runtime()
{
    local status=$?

    trap - EXIT INT TERM

    if [[ -n "$MONGODB_WATCH_PID" ]]
    then
        kill -TERM "$MONGODB_WATCH_PID" 2>/dev/null || true
        wait "$MONGODB_WATCH_PID" 2>/dev/null || true
    fi

    # Every owned Node process is confirmed gone BEFORE MongoDB stops: threads
    # drain their admitted writes against a database that is still up. When
    # termination cannot be confirmed, MongoDB is left running — an unconfirmed
    # process may still be writing — and the launcher exits non-zero. A
    # no-restart master status (core/exit-codes.sh) is kept even then, so the
    # unit's RestartPreventExitStatus= applies (core/launcher-exit.sh).
    bp_launcher_finish "$status" "$pids" "$PWD/runtime/processes/owned" "$MONGODB_ENABLED"
    bp_drain_log "$BP_LOG_TEE_PID"
    exit "$BP_LAUNCHER_STATUS"
}

trap shutdown_runtime EXIT
trap 'exit 143' TERM
trap 'exit 130' INT

if [[ -n "$MONGODB_ENABLED" ]]
then
	mongodb_start || exit 1
	mongodb_watch "$$" "$MONGODB_PID" &
	MONGODB_WATCH_PID=$!
fi

for mjs in $STARTERS
do
	mkdir -p "$BP_RUN_LOG/diagnostics/$mjs"
	# Each master leads its own process group (setsid execs in place: the pid is
	# the master's), so the launcher has a stable ownership boundary for the
	# threads it forks — see core/shutdown-runtime.sh.
	if setsid $NODE_BIN $options --diagnostic-dir="$BP_RUN_LOG/diagnostics/$mjs" --experimental-vm-modules "$PWD/$mjs" $ARGS &
	then
        pids+="$! "
    else
		echo "$mjs exit";
    fi
done

# keepalive: in exit order, so a no-restart stop from ANY master ends the wait
# and the EXIT trap stops the remaining masters gracefully.
bp_wait_masters "$pids"
exit $?
