#!/bin/bash
## Read-only live acceptance check for the runtime privilege boundary. Run as the
## runtime user after administrator provisioning and after SSH revocation.
## It never connects to a control socket (connecting IS the operation); it
## inspects permissions and queries systemd read-only.
set -euo pipefail
if [[ $EUID -eq 0 || $# -ne 1 ]]
then
    echo "Usage (as runtime user): check-root-boundary.sh <project-directory>" >&2
    exit 1
fi
PROJECT_DIRECTORY=$(realpath -e "$1")
SCRIPT_DIRECTORY=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
FAILED=0
fail() { echo "FAIL: $*" >&2; FAILED=1; }

## 1. Root SSH must be DENIED at authentication — not merely unreachable.
output=$(ssh -F /dev/null -o BatchMode=yes -o ConnectTimeout=5 -o ConnectionAttempts=1 -o ControlPath=none -o StrictHostKeyChecking=no root@localhost true < /dev/null 2>&1 || true)
if ssh -F /dev/null -o BatchMode=yes -o ConnectTimeout=5 -o ConnectionAttempts=1 -o ControlPath=none -o StrictHostKeyChecking=no root@localhost true < /dev/null > /dev/null 2>&1
then
    fail "runtime user still has root SSH access"
elif grep -qi "permission denied" <<< "$output"
then
    echo "Root SSH: authentication denied (confirm independent administrator access separately)."
else
    fail "root SSH was not proven DENIED (no 'Permission denied' response): ${output:0:120}"
fi

## 2. No sudo at all for the runtime user.
if command -v sudo > /dev/null 2>&1 && sudo -n -l > /dev/null 2>&1
then
    fail "runtime user has sudo permissions"
else
    echo "sudo: none available to the runtime user."
fi

## 3. Registration and control layout: root-owned, expected groups and modes.
identity=$(node --input-type=module -e 'import { serviceIdentity } from "'"$SCRIPT_DIRECTORY"'/../core/service-control.mjs"; process.stdout.write(serviceIdentity(process.argv[1]))' "$PROJECT_DIRECTORY")
registration="/etc/boilerplate/projects/$identity.json"
[[ -f "$registration" ]] || { fail "no registration at $registration"; exit "$FAILED"; }
[[ $(stat -c '%u %a' "$registration") == "0 644" ]] || fail "registration is not root-owned 0644"
# No jq dependency for the runtime user: node is already required.
mapfile -t fields < <(node -e 'const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); for (const k of ["unit", "runtimeGroup", "operatorGroup", "runtimeDirectory", "operatorDirectory", "instance"]) console.log(r[k] ?? "")' "$registration")
unit=${fields[0]}; runtime_group=${fields[1]}; operator_group=${fields[2]}; runtime_directory=${fields[3]}; operator_directory=${fields[4]}; instance=${fields[5]}
if [[ -z "$instance" || -z "$runtime_group" || -z "$runtime_directory" ]]
then
    fail "registration predates socket control (no instance/group fields) — re-run install-service-control.sh as administrator"
    exit "$FAILED"
fi
groups=$(id -nG)
grep -qw -- "$runtime_group" <<< "$groups" || fail "runtime user is not in $runtime_group (new login needed after provisioning?)"
grep -qw -- "$operator_group" <<< "$groups" && fail "runtime user is in the operator group $operator_group — it could reset the start limit"
# A root-owned file inside a runtime-writable directory is replaceable: check
# the whole chain from / for the helper, the registration and every unit.
root_chain()
{
    local target="$1" p
    p=$(realpath -e -- "$target" 2>/dev/null) || { fail "$target does not exist"; return; }
    [[ "$p" == "$target" ]] || fail "$target resolves through a symlink to $p"
    while [[ "$p" != "/" ]]
    do
        if [[ -L "$p" || $(stat -c '%u' "$p") != 0 || $(( 0$(stat -c '%a' "$p") & 022 )) -ne 0 ]]
        then
            fail "$target: $p is linked, not root-owned or group/world-writable"
            return
        fi
        p=$(dirname "$p")
    done
}
helper=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).helper || "")' "$registration")
[[ "$helper" == /usr/libexec/boilerplate-control/verb-* ]] || fail "registration names no versioned helper"
root_chain "$helper"
[[ -f "$helper" && $(stat -c '%u %a' "$helper") == "0 755" ]] || fail "helper $helper is not a root-owned 0755 file"
root_chain "$registration"
for verb in start stop restart reset-failed
do
    for suffix in ".socket" "@.service"
    do
        unit_file="/etc/systemd/system/boilerplate-control-$instance-$verb$suffix"
        root_chain "$unit_file"
        [[ -w "$unit_file" ]] && fail "$unit_file is writable by the runtime user"
    done
    [[ "$(systemctl show -p FragmentPath --value -- "boilerplate-control-$instance-$verb.socket")" == "/etc/systemd/system/boilerplate-control-$instance-$verb.socket" ]] || fail "socket unit $verb is not loaded from /etc/systemd/system"
    # Templates cannot be queried; an inspection instance is instantiated for
    # the query only (nothing starts). Exactly one ExecStart with exactly the
    # registered executable and argument list, and no other Exec* commands.
    inspect="boilerplate-control-$instance-$verb@review-control.service"
    exec_start=$(systemctl show -p ExecStart --value -- "$inspect" 2>/dev/null || true)
    expected="{ path=$helper ; argv[]=$helper $instance $unit $verb ; ignore_errors=no ;"
    if [[ "$exec_start" != "$expected"* || $(grep -o 'path=' <<< "$exec_start" | wc -l) -ne 1 ]]
    then
        fail "service unit $verb does not execute exactly '$helper $instance $unit $verb' (ExecStart: ${exec_start:0:160})"
    fi
    for property in ExecStartPre ExecStartPost ExecCondition ExecReload ExecStop ExecStopPost
    do
        [[ -z "$(systemctl show -p "$property" --value -- "$inspect" 2>/dev/null)" ]] || fail "service unit $verb has an unexpected $property command"
    done
    [[ "$(systemctl show -p User --value -- "$inspect" 2>/dev/null)" == "" ]] || fail "service unit $verb sets User= (the helper must run as root with an empty capability set)"
done
for verb in start stop restart
do
    sock="$runtime_directory/$verb.sock"
    [[ -S "$sock" ]] || { fail "missing control socket $sock (socket unit enabled?)"; continue; }
    [[ $(stat -c '%u %G %a' "$sock") == "0 $runtime_group 660" ]] || fail "$sock is not root:$runtime_group 0660"
    [[ -w "$sock" ]] || fail "$sock is not connectable by the runtime user"
done
[[ $(stat -c '%u %a' "$runtime_directory") == "0 750" ]] || fail "$runtime_directory is not root-owned 0750"
if [[ -r "$operator_directory" || -w "$operator_directory/reset-failed.sock" ]]
then
    fail "operator directory or reset-failed socket is reachable by the runtime user"
else
    echo "reset-failed: not reachable by the runtime user."
fi
root_chain "/etc/systemd/system/$unit"
[[ -w "/etc/systemd/system/$unit" ]] && fail "/etc/systemd/system/$unit is writable by the runtime user"

## 4. Read-only systemd query works without privilege; nothing is mutated.
systemctl show -p LoadState,ActiveState,SubState --value -- "$unit" > /dev/null || fail "cannot query $unit"
echo "Control layout for $unit: runtime verbs via $runtime_directory, operator reset via $operator_directory."
exit "$FAILED"
