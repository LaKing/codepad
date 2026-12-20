// @DOC The running services of an affected run: finds their CLIs, reads the identity, the run mode and the registrations of each one, and compares the registrations with the static inventory.
//
// Nothing here runs a test. A task or manual thread is never called: it can end at any time, and its tests are accounted for
// by its lifecycle (selftest-plan.mjs). The calls and the client are those of the stage driver (stage-selftest-thread.mjs).
import fs from "node:fs";
import path from "node:path";
import { codePointCompare } from "./release-receipt.mjs";
import { normalizeRunnerInventory } from "./selftest-inventory.mjs";
import { reconcileInventories } from "./selftest-reconcile.mjs";
import { replyValue } from "./selftest-resource-files.mjs";
import { call } from "./stage-selftest-call.mjs";
import { together } from "./stage-selftest-pool.mjs";
import { createThread } from "./stage-selftest-thread.mjs";

const JOBS = 4;
const cliDir = (root) => path.join(root, "runtime/processes/cli");

export const isService = (definition) => definition?.lifecycle !== "task" && definition?.lifecycle !== "manual";

// The starter that the thread CLIs `<starter>.<thread>` name, or null where no application ever ran.
export function cliStarter(root) {
    const dir = cliDir(root);
    const names = fs.existsSync(dir) ? fs.readdirSync(dir).sort(codePointCompare) : [];
    return names.find((name) => !name.startsWith("ipc-") && name.includes("."))?.split(".")[0] ?? null;
}

// Asks each service of the registry for its state: "running", "not-ready", "absent" or "lost". `client` sends its requests.
export async function readServices({ ctx, starter, registry }) {
    const names = Object.keys(registry.threads)
        .filter((name) => isService(registry.threads[name]))
        .sort(codePointCompare);
    const states = await together(names, JOBS, async (name) => {
        const cliName = starter + "." + name;
        if (starter === null || !fs.existsSync(path.join(cliDir(ctx.instance), cliName))) return { state: "absent", identity: null };
        const client = createThread(ctx, cliName);
        const state = await client.describe();
        if (state !== "running") return { state, identity: null };
        return { state: client.ready ? "running" : "not-ready", identity: client.identity, mode: client.mode, ephemeral: client.ephemeral, client };
    });
    return new Map(names.map((name, i) => [name, states[i]]));
}

// The one run mode of the running services, or null when they disagree or do not say.
export function modeOf(services) {
    const modes = new Set([...services.values()].filter((s) => s.state === "running").map((s) => s.mode));
    return modes.size === 1 ? [...modes][0] : null;
}

// What the running services register, against the static inventory made with the same options. `pending` holds
// "<thread>\0<key>" of each migration test that no thread registers now; every other difference is a problem by name.
export async function compareRegistrations({ ctx, starter, services, staticInventory, skipHeavy }) {
    const running = [...services].filter(([, s]) => s.state === "running").map(([name]) => name);
    const args = ["selftest", "--inventory-json", "--benchmarks", ...(skipHeavy ? ["--skip-heavy"] : [])];
    const answers = await together(running, JOBS, async (name) => {
        const reply = await call(ctx, starter + "." + name, args);
        try {
            return reply.complete && reply.code === 0 ? JSON.parse(replyValue(reply.out)) : null;
        } catch {
            return null;
        }
    });
    const liveThreads = Object.fromEntries(running.map((name, i) => [name, answers[i]]));
    const { application, dev } = staticInventory;
    const { differences, explained } = reconcileInventories({ staticInventory, runnerInventory: normalizeRunnerInventory({ application, liveThreads, dev }) });
    return {
        pending: new Set(explained.filter((e) => e.rule === "pending-migration").map((e) => e.thread + "\0" + e.key)),
        problems: differences.map((text) => "the running services differ from the source: " + text),
    };
}
