#!/bin/bash
# Offline only. Exercise the exact native utilities without installing them into the checkout.
set -euo pipefail
cd "$(dirname "$0")/../.."
work=$(mktemp -d "$PWD/runtime/temporary/platform.XXXXXX")
trap 'rm -rf "$work"' EXIT
for tool in flock setsid; do
    cc -Wall -Wextra -Werror -O2 "@boilerplate/platform/$tool.c" -o "$work/$tool"
done
source @boilerplate/core/shutdown-runtime.sh
bp_host_prepare
if [[ $(uname -s) == Darwin ]]
then
    cc -Wall -Wextra -Werror -O2 @boilerplate/tooling/test-darwin-zombie.c -o "$work/zombie"
    "$work/zombie" "$BP_DARWIN_TOOLS/darwin-identity"
fi
[[ $(bp_starttime "$$") == "$(node --input-type=module -e 'import {readStartTime} from "./@boilerplate/core/process-registry.mjs"; console.log(readStartTime(process.ppid))')" ]]
export PATH="$work:$PATH"
busy() {
    local rc=0
    "$@" || rc=$?
    [[ $rc == 1 ]] || { echo "expected contention, got $rc" >&2; exit 1; }
}
(
    exec 9>"$work/lock"
    flock -s -n 9
    exec 7>"$work/lock"
    flock -n -s 7
    busy flock -n "$work/lock" true
    flock -u 7
    busy flock -w 0.03 "$work/lock" true
)
flock -n "$work/lock" true
(
    exec 8>"$work/lock"
    flock -n 8
    busy flock -n "$work/lock" true
    busy flock -s -n "$work/lock" true
    busy flock --nonblock --exclusive "$work/lock" true
)
flock --nonblock "$work/lock" true
setsid bash -c '[[ $$ == $(ps -o pgid= -p "$$" | tr -d " ") ]]'
node --input-type=module - "$work" <<'JS'
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { withConfigLock } from "./@boilerplate/core/config-lock.mjs";
import { withLease } from "./@ai-modules/typesafe/include/lease.mjs";
import { applicationRunning, withMutationLease } from "./@boilerplate/tooling/dependencies.mjs";
import fs from "node:fs";
const root = process.argv[2];
const probe = (file) => spawnSync("flock", ["-n", file, "true"]).status;
const config = root + "/.config-migration.flock";
await withConfigLock(root, async () => assert.equal(probe(config), 1));
assert.equal(probe(config), 0);
await withLease(config, async () => assert.equal(probe(config), 1));
assert.equal(probe(config), 0);
fs.mkdirSync(root + "/@boilerplate");
fs.writeFileSync(root + "/@boilerplate/version", "fixture");
await withMutationLease(root, root, async () => {
    assert.equal(probe(root + "/runtime/processes/dependencies.lock"), 1);
    assert.equal(applicationRunning(root), false);
    await assert.rejects(withMutationLease(root, root, async () => assert.fail()), /lease/);
});
const lock = root + "/runtime/processes/dependencies.lock";
assert.equal(probe(lock), 0);

// An interrupted dependency replacement must not leave the helper holding the lease.
const script = `
    import { withMutationLease } from "./@boilerplate/tooling/dependencies.mjs";
    const dir = process.argv[1];
    await withMutationLease(dir, dir, async () => {
        process.stdout.write("held");
        await new Promise(() => {});
    });
`;
const owner = spawn(process.execPath, ["--input-type=module", "-e", script, root], { stdio: ["ignore", "pipe", "inherit"] });
const exit = once(owner, "exit");
try {
    const held = once(owner.stdout, "data", { signal: AbortSignal.timeout(8000) });
    assert.equal(String((await Promise.race([held, exit]))[0]), "held");
    assert.equal(probe(lock), 1);
    await assert.rejects(withMutationLease(root, root, async () => assert.fail()), /lease/);
} finally {
    owner.kill("SIGKILL");
    await exit;
}
for (let i = 0; i < 80 && probe(lock) === 1; i++) await delay(25);
assert.equal(probe(lock), 0);
await withMutationLease(root, root, async () => assert.equal(probe(lock), 1));
JS
mkdir "$work/owned"
token=$(bp_starttime "$$")
printf '{"pid":%s,"starttime":%s,"thread":"fixture"}\n' "$$" "$token" > "$work/owned/$$.json"
[[ $(bp_owned_now "" "$work/owned") == "$$:$token" ]]
printf '{"pid":%s,"starttime":null}\n' "$$" > "$work/owned/$$.json"
if bp_host_unstamped
then
    [[ $(bp_owned_now "" "$work/owned") == "$$:$token" ]]
else
    if bp_owned_now "" "$work/owned" 2>"$work/unstamped"; then exit 1; fi
    grep -q "missing start time" "$work/unstamped"
fi
# A failed group inspection or unknown identity must veto a clean shutdown.
( bp_host_group() { return 2; }; ! bp_owned_now "123" "" ) 2>"$work/unknown" || exit 1
grep -q "cannot confirm process group" "$work/unknown"
( bp_host_starttime() { return 2; }; ! bp_shutdown_processes "123" "" ) || exit 1
echo "Platform shell checks passed"
