// @DOC Pins `reload.sh --plan` on the running instance: a worker-only change plans the worker, a core change a FULL RESTART, nothing restarts.
/* global ß */
//
// The planner selftests hand in synthetic registries; this one goes through the real path: reload.sh
// reads the registry over a thread CLI socket, runs the planner and prints the plan. --plan must never
// restart anything, so every thread's attempt pointer is compared before and after. The call is an
// asynchronous child process, so this worker keeps serving the CLI request reload.sh makes to it.

import { execFile } from "child_process";
import { readlinkSync } from "fs";
import path from "path";
import { promisify } from "util";

const run = promisify(execFile);

function attempts() {
    const out = {};
    for (const thread of ß.thread.list()) {
        try {
            out[thread] = readlinkSync(path.join(ß.RUN_LOG, "threads", ß.STARTER + "." + thread, "current"));
        } catch {
            out[thread] = null;
        }
    }
    return out;
}

async function reloadPlan(...paths) {
    try {
        const { stdout } = await run("bash", ["@boilerplate/tooling/reload.sh", "--plan", ...paths], { cwd: ß.CWD, timeout: 120000 });
        return stdout;
    } catch (e) {
        throw new Error("reload.sh --plan failed (exit " + e.code + "):\n" + e.stdout + e.stderr, { cause: e });
    }
}

export default async function reloadCliPlan() {
    const before = attempts();
    const scoped = await reloadPlan("@system-modules/selftest-cli/selftest@worker/reload-cli-plan.mjs");
    const workerOnly = /^action scoped$/m.test(scoped) && /^wave 1 worker$/m.test(scoped) && !/^wave 2 /m.test(scoped);
    if (!workerOnly) throw new Error("a worker-only change must plan exactly the worker:\n" + scoped);
    const full = await reloadPlan("@boilerplate/starter.mjs");
    if (!/^action full$/m.test(full) || !/^reason @boilerplate\/starter\.mjs: /m.test(full)) throw new Error("a starter change must plan an explicit full restart:\n" + full);
    const after = attempts();
    if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error("reload.sh --plan restarted a thread: " + JSON.stringify({ before, after }));
}
