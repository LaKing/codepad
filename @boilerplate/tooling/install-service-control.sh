#!/bin/bash
## Administrator-only provisioning of one application instance's lifecycle control:
## the fixed User= service, four socket-activated control verbs (start/stop/restart
## for the runtime group, reset-failed for the operator group), the root-owned
## helper, tmpfiles directories and the registration. No sudo, no daemon.
## Idempotent; refuses conflicts; never starts the application service.
set -euo pipefail
if [[ $EUID -ne 0 || $# -ne 5 ]]
then
    echo "Usage (as administrator): install-service-control.sh <project> <unit.service> <user> <node> <development|production>" >&2
    exit 1
fi
SCRIPT_DIRECTORY=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
PROJECT_DIRECTORY=$(realpath -e "$1")
UNIT_NAME=$2
RUNTIME_ACCOUNT=$3
NODE_EXECUTABLE=$4
INSTANCE_MODE=$5
HELPER_SOURCE="$SCRIPT_DIRECTORY/service-control/verb"
HELPER_DIRECTORY=/usr/libexec/boilerplate-control
source "$SCRIPT_DIRECTORY/../project-root.sh"
if ! require_project_root "$PROJECT_DIRECTORY"
then
    echo "Missing project marker" >&2
    project_root_missing_report
    exit 1
fi
[[ $(id -u "$RUNTIME_ACCOUNT") -ne 0 ]] || { echo "Runtime account must not be root" >&2; exit 1; }
[[ -f "$HELPER_SOURCE" && ! -L "$HELPER_SOURCE" ]] || { echo "Helper source must be a regular file: $HELPER_SOURCE" >&2; exit 1; }
for tool in flock systemd-tmpfiles jq node
do
    command -v "$tool" > /dev/null || { echo "Missing $tool" >&2; exit 1; }
done
for directory in /etc/boilerplate /etc/boilerplate/projects /etc/systemd/system /etc/tmpfiles.d "$HELPER_DIRECTORY"
do
    if [[ -L "$directory" ]]
    then
        echo "Refusing symlinked administrator directory: $directory" >&2
        exit 1
    fi
    install -d -o root -g root -m 0755 "$directory"
done
## One installer at a time on this host: registrations, groups and the helper
## directory are shared between instances.
exec 7> /etc/boilerplate/.install.lock
flock -n 7 || { echo "Another service-control installation is running" >&2; exit 1; }
STAGING_DIRECTORY=$(mktemp -d /etc/boilerplate/.service-control.XXXXXXXX)
trap 'rm -rf "$STAGING_DIRECTORY"' EXIT
## The unit's CPU and memory limits come from the instance's
## config/service-control.json, else from this host's size; an invalid value
## stops the installation here, before anything is installed.
/usr/bin/node "$SCRIPT_DIRECTORY/render-service-control.mjs" "$PROJECT_DIRECTORY" "$UNIT_NAME" "$RUNTIME_ACCOUNT" "$NODE_EXECUTABLE" "$INSTANCE_MODE" "$STAGING_DIRECTORY" "$HELPER_SOURCE"
IDENTITY=$(cat "$STAGING_DIRECTORY/identity")
INSTANCE=$(jq -r .instance "$STAGING_DIRECTORY/metadata")
RUNTIME_GROUP=$(jq -r .runtimeGroup "$STAGING_DIRECTORY/metadata")
OPERATOR_GROUP=$(jq -r .operatorGroup "$STAGING_DIRECTORY/metadata")

## Registration conflicts: a unit owned by another project, or a rename.
for metadata in /etc/boilerplate/projects/*.json
do
    [[ -f "$metadata" ]] || continue
    if jq -e --arg unit "$UNIT_NAME" --arg project "$PROJECT_DIRECTORY" '.unit == $unit and .project != $project' "$metadata" > /dev/null
    then
        echo "Unit is registered to another project: $UNIT_NAME" >&2
        exit 1
    fi
done
if [[ -f "/etc/boilerplate/projects/$IDENTITY.json" ]] && ! jq -e --arg unit "$UNIT_NAME" '.unit == $unit' "/etc/boilerplate/projects/$IDENTITY.json" > /dev/null
then
    echo "Service rename requires administrator retirement of the previous registration and control units" >&2
    exit 1
fi
if [[ -e "/etc/systemd/system/$UNIT_NAME" ]]
then
    existing_project=$(systemctl show -p WorkingDirectory --value "$UNIT_NAME")
    existing_user=$(systemctl show -p User --value "$UNIT_NAME")
    if [[ "$existing_project" != "$PROJECT_DIRECTORY" || "$existing_user" != "$RUNTIME_ACCOUNT" ]]
    then
        echo "Refusing to overwrite a service for a different project or user" >&2
        exit 1
    fi
fi

## Helper: content-addressed, copied, never linked, root-owned, outside every
## application tree. Each instance's units reference the helper version they
## were rendered with, so installing one instance never changes another's
## helper; retiring old versions is explicit administrator maintenance.
HELPER_VERSION=$(cat "$STAGING_DIRECTORY/helper-version")
HELPER_PATH="$HELPER_DIRECTORY/verb-$HELPER_VERSION"
if [[ "$(sha256sum < "$HELPER_SOURCE" | cut -c1-16)" != "$HELPER_VERSION" ]]
then
    echo "Helper source does not match the rendered helper version" >&2
    exit 1
fi
if [[ -e "$HELPER_PATH" ]]
then
    [[ ! -L "$HELPER_PATH" && "$(stat -c '%u %g %a' "$HELPER_PATH")" == "0 0 755" ]] || { echo "Existing helper $HELPER_PATH is not a root-owned 0755 regular file" >&2; exit 1; }
    cmp -s "$HELPER_SOURCE" "$HELPER_PATH" || { echo "Existing helper $HELPER_PATH differs from its version — refusing to overwrite" >&2; exit 1; }
else
    install -o root -g root -m 0755 -T "$HELPER_SOURCE" "$STAGING_DIRECTORY/helper-copy"
    mv -T "$STAGING_DIRECTORY/helper-copy" "$HELPER_PATH"
fi

## Groups: the runtime account joins the runtime group only. The operator group
## starts empty; administrators add themselves deliberately.
getent group "$RUNTIME_GROUP" > /dev/null || groupadd -r "$RUNTIME_GROUP"
getent group "$OPERATOR_GROUP" > /dev/null || groupadd -r "$OPERATOR_GROUP"
usermod -a -G "$RUNTIME_GROUP" "$RUNTIME_ACCOUNT"
if id -nG "$RUNTIME_ACCOUNT" | tr ' ' '\n' | grep -qx -- "$OPERATOR_GROUP"
then
    echo "Refusing: runtime account is a member of the operator group $OPERATOR_GROUP" >&2
    exit 1
fi

## Retire the sudo prototype for this identity if present. The sudo package
## itself is administrator maintenance (see documentation/service-control.md).
if [[ -e "/etc/sudoers.d/boilerplate-$IDENTITY" ]]
then
    rm -f -- "/etc/sudoers.d/boilerplate-$IDENTITY"
    echo "Removed prototype sudoers fragment for $IDENTITY"
fi

## Atomic installation; mv -T does not follow a pre-existing target symlink.
## The name → path map is shared with the drift check of quick-deploy.sh (service-control-sync.sh).
source "$SCRIPT_DIRECTORY/service-control-sync.sh"
while IFS= read -r name
do
    destination=$(bp_service_destination "$name" "$UNIT_NAME" "$INSTANCE" "$IDENTITY") || { echo "Unexpected rendered file: $name" >&2; exit 1; }
    [[ -n "$destination" ]] || continue
    chmod 0644 "$STAGING_DIRECTORY/$name"
    chown root:root "$STAGING_DIRECTORY/$name"
    mv -T "$STAGING_DIRECTORY/$name" "$destination"
done < "$STAGING_DIRECTORY/manifest"

systemd-tmpfiles --create "/etc/tmpfiles.d/boilerplate-control-$INSTANCE.conf"
systemctl daemon-reload
for verb in start stop restart reset-failed
do
    systemctl enable --now "boilerplate-control-$INSTANCE-$verb.socket"
done
echo "Installed $UNIT_NAME, control sockets for instance $INSTANCE (runtime group $RUNTIME_GROUP, operator group $OPERATOR_GROUP); the service was not started."
echo "The runtime account's new group membership applies to new logins/sessions only."
