#!/bin/bash

# Unmatched globs expand to nothing instead of the literal pattern, so the
# `*/*/dnf.sh` and `*/*/npm.sh` loops don't try to bash a non-existent file
# named after the pattern when no module ships such a script.
shopt -s nullglob

## Failure reporting (audit 606). A refusal names its line through
## install_failed; an unchecked command that fails is recorded by the ERR trap
## with its line and command, and the completion gate at the end refuses
## INSTALL COMPLETE if any was. Wrapper installers source this file, so there
## is no `set -E` and the trap is cleared before returning.
# BEGIN failure reporting
INSTALL_ERRORS=0
install_failed()
{
    echo "INSTALL FAILED at line ${BASH_LINENO[0]}: $1" >&2
    exit 1
}
trap 'status=$?; INSTALL_ERRORS=$((INSTALL_ERRORS + 1)); echo "INSTALL command failed at line $LINENO: $BASH_COMMAND (exit $status)" >&2' ERR
# END failure reporting

echo ""
echo "INSTALL @boilerplate/install.sh"
echo ""
echo "INSTALL Load default values"

## The instance root is the directory above this script, never derived from
## $PWD: `bash @boilerplate/install.sh` from the root once yielded /srv/srv.
## Logical, not `pwd -P`: an uplinked root reaches @boilerplate through a
## symlink into the source tree, and the root is the side holding the link.
INSTALL_DIRECTORY=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
source "$INSTALL_DIRECTORY/project-root.sh" || install_failed "cannot load $INSTALL_DIRECTORY/project-root.sh"

# Default-only assignments: a wrapper install.sh (e.g. codepad's) sets these
# before sourcing, and its values must win.
: "${workingDirectory:=$(dirname "$INSTALL_DIRECTORY")}"
: "${project:=$(basename "$workingDirectory")}"
: "${user:=codepad}"
: "${home:=/var/$user}"
: "${service:=project}"        # systemd unit name: $service.service
: "${node_env:=development}"   # NODE_ENV baked into the unit

echo "- project: $project"
echo "- user: $user"
echo "- home: $home"
echo "- workingDirectory: $workingDirectory"
echo "- service: $service.service"
echo "- node_env: $node_env"

## A wrong root is refused before anything is installed, created or chowned.
if ! require_project_root "$workingDirectory"
then
    project_root_missing_report
    install_failed "$workingDirectory is not a Boilerplate project root; nothing was changed"
fi

echo "INSTALL Check root privileges"
if [ "$EUID" -ne 0 ]
then
    install_failed "This script must be run as root"
fi

## Launcher, certificate provisioning and config migration require kernel flock.
## Resolve by executable: Fedora splits it into util-linux-core.
dnf -y install /usr/bin/flock jq || install_failed "dnf install flock jq"
if [ ! -d /proc/self/fd ]
then
    install_failed "Config migration requires Linux /proc/self/fd"
fi

## Create codepad user if it does not exist
if ! id -u $user > /dev/null 2>&1; then
  echo "INSTALL Adding user $user with UID 804 or default UID"
  useradd -m -d $home -u 804 $user || useradd -m -d $home $user
fi

mkdir -p "$home" || install_failed "create $home"
chown $user:$user $home || install_failed "chown $home"

## Resolve the source tree (where node_modules actually live) by following the
## @boilerplate symlink. When install.sh runs in a non-symlinked layout the
## realpath resolves to the same directory as $workingDirectory.
sourceDirectory=$(dirname "$(readlink -f "$workingDirectory/@boilerplate")")

## Sentinel-checked chown of both trees. `git reset --hard HEAD` (run by
## D250-setup.sh as root) rewrites the working tree as root-owned, so any
## tracked file under $sourceDirectory (we use `@boilerplate/version`) is the
## canary for
## the source tree. For $workingDirectory itself, ownership of the directory
## is the canary.
chown_if_needed() {
    local target="$1"     # sentinel path (file or dir)
    local tree="$2"       # tree to chown -R
    if [ -e "$target" ] && [ "$(stat -c '%U' "$target" 2>/dev/null)" = "$user" ]; then
        return 0
    fi
    echo "INSTALL Chowning $tree to $user (sentinel: $target)"
    chown -R "$user:$user" "$tree" || install_failed "chown -R $tree"
}

chown_if_needed "$workingDirectory"          "$workingDirectory"
## @boilerplate/version, not root `version`: root `version` is a SYMLINK to it in
## a framework tree and a real file only in a vendored application tree, so the
## framework file is the one sentinel that exists, unresolved, in both.
chown_if_needed "$sourceDirectory/@boilerplate/version" "$sourceDirectory"

## Every hand-off to $user starts in the project, never in root's unreadable cwd
## (children that restore their working directory, such as find, fail there).
cd "$workingDirectory" || install_failed "cannot enter $workingDirectory"

# Create operational scratch and configuration as the runtime user. TLS provisioning
# belongs to runtime; installation must not create a competing root cert store.
runuser -l "$user" -c "mkdir -p '$workingDirectory/runtime/temporary' '$workingDirectory/config'" \
    || install_failed "create runtime/temporary and config"

## Run all module install scripts. @installation-modules/nodejs/dnf.sh sets up
## nvm + the latest upstream Node.js for the framework runtime user.
## Export `user` so child scripts see it.
export user workingDirectory
echo "INSTALL Installing all files from current working directory matching */*/dnf.sh"
for file in $workingDirectory/*/*/dnf.sh; do
  echo "INSTALL Running $file"
  if ! (cd "$workingDirectory" && bash "$file")
  then
      echo "INSTALL FAILED: $file" >&2
      exit 1
  fi
done

NODE_MAJOR=$(tr -d '[:space:]' < "$workingDirectory/@boilerplate/node-version")
echo "INSTALL Pinned Node major: $NODE_MAJOR (installed: $(runuser -l $user -c 'ls ~/.nvm/versions/node' | tr '\n' ' '))"

## The pinned major's executable, resolved explicitly — not the account's nvm default.
NODE_BIN=$(runuser -l $user -c "source ~/.nvm/nvm.sh && nvm which $NODE_MAJOR")

if [ ! -f "$NODE_BIN" ]; then
  install_failed "Node.js binary not found in the expected directory: $NODE_BIN"
fi
echo "INSTALL NODE_BIN: $NODE_BIN"

## Adopt existing operational artifacts before any provisioning creates destinations.
if ! runuser -u "$user" -- env NODE_BIN="$NODE_BIN" \
    bash "$workingDirectory/@boilerplate/tooling/migrate-runtime.sh" --apply "$workingDirectory"
then
    install_failed "Runtime adoption refused; stop this instance and resolve the reported conflict"
fi

## MongoDB is project state, not an OS-global service. Provision its complete
## layout under <project>/runtime/mongodb as the framework runtime user. A legacy
## /var/lib/mongo creates MIGRATION_REQUIRED and prevents an empty first boot.
##
## Provisioning can REFUSE — an unsupported project path, a Unix socket path over
## the length limit, an invalid or (in production) an unstated WiredTiger budget.
## This file has no `set -e`, so an unchecked call printed the refusal and then
## reported a successful install with mongod.conf never written. The refusal names
## its own fix; abort here and re-run this installer once it is applied.
##
## And the module is the switch, exactly as in @boilerplate/starter.sh: a project that
## did not link @installation-modules/mongodb has no database, so there is nothing to
## provision and that is not a refusal. Unconditional, the call turned a missing module
## into "No such file or directory" followed by a refusal message naming a cause that
## was not the cause. Both branches say what was decided — an installer silent about the
## database is how you find that out at first boot instead of here.
MONGODB_PROVISION="$workingDirectory/@installation-modules/mongodb/provision.sh"
if [ -f "$MONGODB_PROVISION" ]; then
  if ! runuser -u "$user" -- env NODE_ENV="$node_env" NODE_BIN="$NODE_BIN" \
      bash "$MONGODB_PROVISION" "$workingDirectory"
  then
    install_failed "MongoDB provisioning refused (see the message above). Nothing after this point ran."
  fi
else
  echo "INSTALL @installation-modules/mongodb is not linked — no project database to provision"
fi

## create codepad .ssh keys
echo "INSTALL Creating .ssh directory for user $user"
mkdir -p $home/.ssh || install_failed "create $home/.ssh"
echo "INSTALL Setting ownership of .ssh directory to user $user"
chown $user:$user $home/.ssh || install_failed "chown $home/.ssh"
echo "INSTALL Setting permissions of .ssh directory"
chmod 700 $home/.ssh || install_failed "chmod $home/.ssh"

echo "INSTALL Checking if SSH key exists for user $user"
if [[ ! -f "$home/.ssh/id_rsa" ]]
then
    echo "INSTALL Generating SSH key for user $user"
    runuser -u "$user" -- ssh-keygen -t rsa -b 2048 -f "$home/.ssh/id_rsa" -N "" || install_failed "ssh-keygen"
fi
if [[ ! -f "$home/.ssh/id_rsa.pub" ]]
then
    runuser -u "$user" -- bash -c 'umask 077; ssh-keygen -y -f "$1" > "$1.pub"' bash "$home/.ssh/id_rsa" || install_failed "derive id_rsa.pub"
fi

echo "INSTALL Checking SSH authorization without replacing existing keys"
runuser -u "$user" -- bash "$workingDirectory/@boilerplate/tooling/authorize-key.sh" \
    "$home/.ssh/authorized_keys" < "$home/.ssh/id_rsa.pub" || install_failed "authorize-key"

## Local MCP application-administrator token: created once as the runtime user,
## preserved when valid (tooling/mcp-token.mjs). Without it the local MCP
## transport refuses every caller.
runuser -u "$user" -- /usr/bin/node "$workingDirectory/@boilerplate/tooling/mcp-token.mjs" provision "$workingDirectory" || install_failed "mcp-token provision"

## Install fixed User= service and exact lifecycle authorization. This is an
## administrator operation; runtime callers cannot change unit definitions.
bash "$workingDirectory/@boilerplate/tooling/install-service-control.sh" \
    "$workingDirectory" "$service.service" "$user" "$NODE_BIN" "$node_env" || install_failed "install-service-control"

## The database-backup base outside every project tree (/srv is root-owned, so the
## application cannot create it). Idempotent; each instance makes only its own directory.
backupBase="$workingDirectory/@database-modules/database-backup/tooling/provision-base.sh"
if [[ -f "$backupBase" ]]
then
    bash "$backupBase" "$user" || install_failed "database-backup base directory"
fi

## Prepare every module's dependencies from its committed lockfile (npm ci) with
## the pinned Node. Boot only VERIFIES the prepared trees; it never resolves or
## installs. The tool refuses while the application (or a sibling sharing the
## framework checkout) is running.
echo "INSTALL Preparing module dependencies from lockfiles"
if ! runuser -l "$user" -c "cd '$workingDirectory' && NODE_BIN='$NODE_BIN' bash @boilerplate/tooling/dependencies.sh install"; then
  install_failed "dependency preparation (see @boilerplate/documentation/dependency-releases.md)"
fi

## remove apache — only when present
if rpm -q httpd >/dev/null 2>&1; then
    echo "INSTALL Remove httpd"
    if systemctl is-active --quiet httpd
    then
        systemctl stop httpd || install_failed "stop httpd"
    fi
    dnf -y remove httpd || install_failed "dnf remove httpd"
fi

## enable / start only when not already
if ! systemctl is-enabled --quiet $service.service; then
    echo "INSTALL Enabling $service.service"
    systemctl enable $service.service || install_failed "enable $service.service"
fi

## When invoked from a wrapper (e.g. D250-setup.sh) that runs cleanup after
## install and starts the service itself, set INSTALL_NO_START=1 to skip the
## start here. Avoids the service starting just to be torn down again.
if [ "${INSTALL_NO_START:-0}" = "1" ]; then
    echo "INSTALL Skipping service start (INSTALL_NO_START=1)"
elif [ -f "$workingDirectory/runtime/mongodb/MIGRATION_REQUIRED" ]; then
    echo "INSTALL Skipping service start: project-local MongoDB migration is required"
    cat "$workingDirectory/runtime/mongodb/MIGRATION_REQUIRED"
elif ! systemctl is-active --quiet $service.service; then
    echo "INSTALL Starting $service.service"
    systemctl start $service.service || install_failed "start $service.service"
fi

# BEGIN completion gate
trap - ERR
[ "$INSTALL_ERRORS" -eq 0 ] || install_failed "$INSTALL_ERRORS unchecked command(s) failed above; installation is incomplete"
echo "INSTALL COMPLETE"
# END completion gate
