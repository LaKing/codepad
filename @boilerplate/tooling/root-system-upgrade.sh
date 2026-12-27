#!/bin/bash
## @DOC Root step: upgrades the Fedora packages of one application container, except the MongoDB server, whose version the release decides.
##
##   bash @boilerplate/tooling/root-system-upgrade.sh check   # lists the pending packages, changes nothing, needs no root
##   bash @boilerplate/tooling/root-system-upgrade.sh apply   # AS ROOT: installs them
##
## From another machine, without copying the file:
##   ssh root@<container> bash -s -- check < @boilerplate/tooling/root-system-upgrade.sh
##
## The MongoDB server (mongodb-org*) is excluded because version-policy.sh states its patch and a release installs it with the service stopped
## and a cold backup taken; a plain `dnf upgrade` would replace the server under a running application with whatever
## patch the repository offers that day. Node comes from nvm and the release as well.
## Nothing is restarted: processes keep the old libraries until the operator restarts the container.
set -euo pipefail

step=${1:-}
[[ $step == check || $step == apply ]] || { echo "Usage: root-system-upgrade.sh check|apply" >&2; exit 1; }
grep -q '^ID=fedora$' /etc/os-release || { echo "Not a Fedora host." >&2; exit 1; }
options=(--refresh '--exclude=mongodb-org*')

if [[ $step == check ]]
then
    ## check-upgrade exits 100 when upgrades are pending.
    status=0
    dnf "${options[@]}" check-upgrade || status=$?
    [[ $status -eq 0 || $status -eq 100 ]] || exit "$status"
    exit 0
fi

[[ $EUID -eq 0 ]] || { echo "Run as root." >&2; exit 1; }
dnf -y "${options[@]}" upgrade
echo "Installed on $(hostname). Restart the container so that every process uses the new libraries."
