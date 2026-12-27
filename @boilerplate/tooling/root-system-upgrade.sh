#!/bin/bash
## @DOC Root step: upgrades the Fedora packages of one application container, except systemd and the MongoDB server.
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
## systemd is excluded because srvctl mounts /etc/systemd/network read-only from the host: rpm cannot unpack the package
## that owns the directory and leaves the old systemd beside new shared libraries, so systemctl stops working and the
## container would not boot again (devstage, 2026-12-27).
## Upgrade systemd only offline: with the container stopped, from the host (owner, 2026-12-27).
## Nothing is restarted: processes keep the old libraries until the operator restarts the container.
set -euo pipefail

step=${1:-}
[[ $step == check || $step == apply ]] || { echo "Usage: root-system-upgrade.sh check|apply" >&2; exit 1; }
grep -q '^ID=fedora$' /etc/os-release || { echo "Not a Fedora host." >&2; exit 1; }
options=(--refresh '--exclude=mongodb-org*' '--exclude=systemd*')

if [[ $step == check ]]
then
    ## check-upgrade exits 100 when upgrades are pending.
    status=0
    dnf "${options[@]}" check-upgrade || status=$?
    [[ $status -eq 0 || $status -eq 100 ]] || exit "$status"
    exit 0
fi

[[ $EUID -eq 0 ]] || { echo "Run as root." >&2; exit 1; }
## A package may switch a service off: where sendmail is installed too, the postfix package's `alternatives` call disables
## postfix, and mail stops at the next restart. What was enabled before stays enabled.
enabled_units() { systemctl list-unit-files --state=enabled --no-legend --plain | awk '{print $1}' | sort; }
before=$(enabled_units)
status=0
dnf -y "${options[@]}" upgrade || status=$?
comm -23 <(echo "$before") <(enabled_units) | while read -r unit
do
    [[ -n $unit ]] || continue
    systemctl cat "$unit" > /dev/null 2>&1 || { echo "No longer installed: $unit"; continue; }
    systemctl enable "$unit" && echo "Enabled again: $unit"
done
[[ $status -eq 0 ]] || { echo "The upgrade failed: do NOT restart the container before this is repaired." >&2; exit "$status"; }
echo "Installed on $(hostname). Restart the container so that every process uses the new libraries."
