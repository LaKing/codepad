#!/bin/bash
## devpanel's modules tier, lint step: the stage instance's own ESLint and config over the changed files of the
## candidate (the current directory), because a candidate archive holds no node_modules. Called by the project's
## testDrive.modules.lint as `bash @boilerplate/tooling/stage-lint.sh <instance> {{files}}`; the files are
## candidate-relative. Runs as the tier's account (root over SSH) with the instance's pinned Node.
##
## After ESLint, and also when no file is left to lint, it runs the offline gates (offline-gates.mjs) over the
## whole candidate in the boot tester's mode: --framework, with the known-red list honoured. A red or unvetted
## gate that is not on that list fails the step: it prints the gate's name and the gate's own output lines, and
## the last line is `offline-gates OK (...)` or `offline-gates FAILED (...)`. Exit: ESLint's code when it fails,
## else the gates' (0 green, 1 a gate failed, 2 the aggregate gave no report).
## Decision: the verdict (readKnownRed, verdict, KNOWN_RED_FILE, KNOWN_RED_CEILING) is imported from the
## candidate's @system-modules/tester@dev/selftest@worker/offline-gates.mjs, the one owner of the known-red
## ratchet, as operator-script-check.sh imports a tester selftest. A second copy could drift from the boot test.
## Pitfall: the gates read the candidate's own tooling, so a candidate without that tester file fails here.
## Regression: test-stage-lint.sh, driven by selftest-cli/selftest@worker/stage-lint-offline.mjs.
## Usage: bash @boilerplate/tooling/stage-lint.sh <instance-root> <file>...
set -euo pipefail
instance=${1:?instance root}; shift
# A changed path the candidate deleted is in {{files}} too, and ESLint refuses a pattern that matches no file.
existing=()
for file in "$@"; do [ -e "$file" ] && existing+=("$file"); done
set -- ${existing[@]+"${existing[@]}"}
source "$instance/@boilerplate/tooling/stage-node-env.sh" "$instance"
rc=0
if [ $# -gt 0 ]
then
    "$NODE_BIN" "$instance/@system-modules/eslint/node_modules/eslint/bin/eslint.js" --config "$instance/@boilerplate/tooling/eslint.config.mjs" --no-warn-ignored "$@" || rc=$?
else
    echo "no files to lint"
fi
gates=0
"$NODE_BIN" --input-type=module - "$PWD" << 'NODE' || gates=$?
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const root = process.argv[2];
const test = await import(pathToFileURL(root + "/@system-modules/tester@dev/selftest@worker/offline-gates.mjs").href);
const run = spawnSync(process.execPath, [root + "/@boilerplate/tooling/offline-gates.mjs", "--framework", "--json", root], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
let report = null;
try {
    report = JSON.parse(run.stdout);
} catch {
    // Reported below with the aggregate's own output.
}
if (report === null || report.error !== undefined) {
    console.log((run.stderr + run.stdout).trim());
    console.log("offline-gates FAILED (the aggregate gave no report, exit " + run.status + ")");
    process.exit(2);
}
const known = test.readKnownRed(readFileSync(root + "/" + test.KNOWN_RED_FILE, "utf8"));
const v = test.verdict(report.gates, known, test.KNOWN_RED_CEILING);
for (const g of report.gates.filter((gate) => gate.state !== "ok")) {
    const listed = g.state === "red" && known.includes(g.gate) ? " (known red, reported not enforced)" : "";
    console.log(g.state.toUpperCase() + " " + g.gate + listed + " — " + g.summary);
    for (const line of g.tail) console.log("  | " + line);
}
for (const failure of v.failures) console.log("known-red list (" + test.KNOWN_RED_FILE + "): " + failure);
const reported = v.reported.length > 0 ? "; known red, reported not enforced: " + v.reported.join(", ") : "";
if (v.red.length + v.unvetted.length + v.failures.length === 0) {
    console.log("offline-gates OK (" + report.counts.total + " gates, --framework" + reported + ")");
    process.exit(0);
}
console.log("offline-gates FAILED (red: " + (v.red.join(", ") || "none") + "; unvetted: " + (v.unvetted.join(", ") || "none") + reported + ")");
process.exit(1);
NODE
[ "$rc" -ne 0 ] && exit "$rc"
exit "$gates"
