// @DOC Shared fixture of the reload-plan selftests: a synthetic thread registry, a scratch module tree and a runner for @boilerplate/tooling/reload-plan.mjs.
/* global ß */
//
// The planner is boot-free tooling (no ß), so the selftests drive it as a child process the way
// verify-sink-window drives verify.sh. A scratch tree is a second --root beside the project: its probe
// modules are mapped by the project's REAL loaders and registries, which is what the tests pin.

import { execFile } from "child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import path from "path";
import { promisify } from "util";

const run = promisify(execFile);

export const DEV_THREADS = {
    proxy: { lifecycle: "essential", roles: {} },
    worker: { lifecycle: "service", roles: { documentation: {} } },
    admin: { lifecycle: "service", dependency: ["worker", "builder"], roles: { servers: { port: 8001, build: "admin" } } },
    sensor: { lifecycle: "service", dependency: "worker", roles: { sensors: {} } },
    builder: { lifecycle: "service", roles: { builder: {} } },
    doctag: { lifecycle: "task", dependency: "builder", roles: { documentation: {} } },
    tester: { lifecycle: "task", exit: "self", roles: {} },
};
export const ALL = Object.keys(DEV_THREADS).sort();

// files: { "<collection>/<module>/<path>": "<content>" } under a fresh scratch root.
export function scratchTree(files = {}) {
    const base = ß.RUNTIME.temporary;
    mkdirSync(base, { recursive: true });
    const root = mkdtempSync(path.join(base, "reload-plan-"));
    for (const [rel, content] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        writeFileSync(path.join(root, rel), content);
    }
    return { root, dispose: () => rmSync(root, { recursive: true, force: true }) };
}

// The --json plan, or { exit, stderr } when the planner refused the arguments (exit 2).
export async function plan(paths, { roots = [], registry = { dev: true, threads: DEV_THREADS }, extra = [] } = {}) {
    const tree = scratchTree({ "registry.json": JSON.stringify(registry) });
    const args = ["@boilerplate/tooling/reload-plan.mjs", "--json", "--registry", path.join(tree.root, "registry.json"), "--root", ß.CWD];
    for (const root of roots) args.push("--root", root);
    try {
        const { stdout } = await run(process.execPath, [...args, ...extra, ...paths], { cwd: ß.CWD, timeout: 120000 });
        return JSON.parse(stdout);
    } catch (e) {
        if (e.code === 2) return { exit: 2, stderr: String(e.stderr) };
        throw new Error("reload-plan.mjs failed: " + (e.stderr || e.message), { cause: e });
    } finally {
        tree.dispose();
    }
}

export function expectThreads(name, result, index, want) {
    const got = result.args?.[index]?.threads;
    const sorted = [...want].sort();
    if (!Array.isArray(got) || got.join(",") !== sorted.join(",")) {
        throw new Error(name + ": expected exactly [" + sorted.join(",") + "], got " + JSON.stringify(result.args?.[index] ?? result));
    }
}

// Per-argument verdicts survive in a batch: one planner run parses the whole tree (about 2 s), so the
// tests ask many paths at once and read result.args[i].
export function expectFull(name, result, index) {
    const arg = result.args?.[index];
    if (typeof arg?.full !== "string" || arg.full === "") throw new Error(name + ": expected a full restart with a reason, got " + JSON.stringify(arg ?? result));
}

export function expectAction(name, result, action) {
    if (result.action !== action) throw new Error(name + ": expected action " + action + ", got " + JSON.stringify(result));
}
