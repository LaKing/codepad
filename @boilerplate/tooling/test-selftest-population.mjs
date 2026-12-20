#!/usr/bin/env node
// @DOC Offline fixture tests for the selftest population: the static inventory of one application against the real runner, the messages of their comparison, and the thread declarations this tree ships.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadParser } from "./import-specifiers.mjs";
import { buildStaticInventory, discoverThreadRegistry, normalizeRunnerInventory, serializeInventory } from "./selftest-inventory.mjs";
import { reconcileInventories } from "./selftest-reconcile.mjs";
import { discoverThreads } from "../core/thread-discovery.mjs";
import { runnerInventories, writeFiles } from "./test-selftest-runner-fixture.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const PROJECT = path.resolve(path.dirname(SELF), "../..");
const parser = loadParser();
if (parser === null) {
    const res = spawnSync(process.execPath, ["--expose-internals", SELF], { stdio: "inherit" });
    process.exit(res.status ?? 1);
}
process.env.NODE_ENV = "development";

globalThis.selftestBodyCalls = 0;
const body = "export default async function () { globalThis.selftestBodyCalls++; }\n";
const threadsFile = (definition) => "export default function () {\n    return { " + definition + " };\n}\n";
const WORKER = threadsFile('worker: { lifecycle: process.env.NODE_ENV === "production" ? "task" : "service", dependency: [], roles: {} }');
const SELFTEST = "app-modules/cases/selftest";

// zeta is declared before front, so it represents the servers role although front sorts first.
const APP = {
    "deployment-scope.json": JSON.stringify({ applicationFiles: ["AppOne.mjs"] }),
    "app-modules/back/threads.mjs": threadsFile('zeta: { lifecycle: "service", roles: { servers: { port: 1, build: "zeta" } } }'),
    "app-modules/base/threads.mjs": WORKER,
    "app-modules/front/threads.mjs": threadsFile('[this.module]: { lifecycle: "service", roles: { servers: { port: 2, build: "front" } } }'),
    [SELFTEST + "/everywhere.mjs"]: body,
    [SELFTEST + "/only@worker.mjs"]: body,
    [SELFTEST + "/mode@dev.mjs"]: body,
    [SELFTEST + "/mode@prod.mjs"]: body,
    [SELFTEST + "/refused.mjs"]: 'export const isolated = "unsuffixed";\nexport const once = "unsuffixed";\n' + body,
    [SELFTEST + "@servers/once.mjs"]: 'export const once = "one server";\nexport const isolated = "private";\n' + body,
    [SELFTEST + "@servers.build:front/front-only.mjs"]: body,
    [SELFTEST + "@worker/heavy.mjs"]: 'export const heavy = "90 s";\n' + body,
    [SELFTEST + "@worker/bad-value.mjs"]: "export const heavy = 5;\nexport const treeWide = true;\nexport const external = '';\n" + body,
    [SELFTEST + "@worker/bench.mjs"]: 'export const benchmark = "a figure";\nexport const system = true;\n' + body,
    [SELFTEST + "@worker/destroys.mjs"]: "export const destructive = true;\n" + body,
    "app-modules/alone/selftest.json": JSON.stringify({ serial: "one port" }),
    "app-modules/alone/selftest@worker/alone.mjs": body,
    "app-modules/twice/selftest@dev/same.mjs": body,
    "app-modules/twice/selftest@worker/same.mjs": body,
    "app-migration-modules/2026-01-01-once/migration.json": "{}",
    "app-migration-modules/2026-01-01-once/selftest/migrates.mjs": body,
};

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "selftest-population-")));
try {
    // 1. The static inventory agrees with the runner on threads, roles, once, skips and duplicate keys, and runs no test.
    const app = path.join(tmp, "app");
    writeFiles(app, APP);
    fs.symlinkSync("everywhere.mjs", path.join(app, SELFTEST, "linked.mjs"));
    const registry = discoverThreadRegistry({ root: app, parser });
    assert.deepEqual(registry.failures, []);
    for (const options of [{}, { benchmarks: true, skipHeavy: true }, { filter: "cases/", includeTreeWide: true }]) {
        const build = () => buildStaticInventory({ root: app, registry, parser, options });
        const staticInventory = build();
        assert.equal(serializeInventory(staticInventory), serializeInventory(build()), "repeated JSON output must be byte-for-byte identical");
        const live = await runnerInventories(app, options);
        const runnerInventory = normalizeRunnerInventory({ application: live.worker.application, liveThreads: live });
        const result = reconcileInventories({ staticInventory, runnerInventory });
        assert.deepEqual(result.differences, []);
        assert.deepEqual(result.explained, [{ rule: "pending-migration", thread: "worker", key: "2026-01-01-once/migrates" }]);
        assert.deepEqual(result.counts.worker, { static: 11, runner: 10 });
        assert.equal(serializeInventory(staticInventory.threads.zeta), serializeInventory(runnerInventory.threads.zeta));
        assert.equal(staticInventory.threads.front.tests["cases/once"].once, "zeta", "the first declared thread represents a role");
        assert.deepEqual(staticInventory.duplicateKeys, [
            { thread: "worker", key: "twice/same", existing: "app-modules/twice/selftest@worker/same.mjs", overwriting: "app-modules/twice/selftest@dev/same.mjs" },
        ]);
        // The comparison names the thread, the key, the field and both values of what differs, and an answer that is none.
        const drifted = structuredClone(runnerInventory);
        delete drifted.threads.worker.tests["cases/heavy"];
        drifted.threads.front.roles = [];
        drifted.threads.zeta.tests["cases/once"].once = false;
        drifted.duplicateKeys = [];
        assert.deepEqual(reconcileInventories({ staticInventory, runnerInventory: drifted }).differences, [
            'front: roles differ: static ["servers"], runner []',
            "worker: duplicate keys differ: static " + JSON.stringify(staticInventory.duplicateKeys) + ", runner []",
            "worker: cases/heavy is not registered by the runner",
            'zeta: cases/once differs in once: static "zeta", runner false',
        ]);
        const unanswered = normalizeRunnerInventory({ application: "AppOne", liveThreads: { worker: null } });
        assert.deepEqual(reconcileInventories({ staticInventory, runnerInventory: unanswered }).differences, ["worker: missing or invalid runner inventory"]);
    }
    assert.equal(globalThis.selftestBodyCalls, 0, "an inventory must not call a test body");

    // 2. Every thread declaration this tree ships is read completely: the same threads, order, lifecycle and roles as running it.
    for (const mode of ["development", "production"]) {
        process.env.NODE_ENV = mode;
        const dev = mode === "development";
        const { thread_definitions: shipped } = await discoverThreads({}, { cwd: PROJECT });
        const shape = (threads) => Object.entries(threads).map(([name, { lifecycle, roles }]) => [name, lifecycle, JSON.parse(JSON.stringify(roles))]);
        const read = discoverThreadRegistry({ root: PROJECT, parser, dev });
        assert.deepEqual(read.failures, []);
        assert.deepEqual(shape(read.threads), shape(shipped));
    }
    process.env.NODE_ENV = "development";

    process.stdout.write("test-selftest-population OK\n");
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}
