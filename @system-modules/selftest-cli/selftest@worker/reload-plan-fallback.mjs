// @DOC Pins reload-plan.mjs's full-restart decision: what a thread restart cannot reload is an explicit FULL with its reason, never a silent scope.
//
// The master imports @boilerplate/ and alone reads threads.mjs, listeners.mjs and boilerplate.mjs
// (core/thread-discovery.mjs), caching the definitions; no thread restart reaches them. A path outside every
// collection (the entry file, config/) has no thread to restart either. A loader module is NOT one of
// these: it runs inside threads, so a change to it stays scoped to the threads that load it.

import { ALL, expectAction, expectFull, expectThreads, plan, scratchTree } from "../harness/reload-plan-fixture.mjs";

export default async function reloadPlanFallback() {
    const full = [
        "@boilerplate/starter.mjs",
        "@boilerplate/core/module-manager.mjs",
        "@database-modules/worker/threads.mjs",
        "probe-modules/probe-a/listeners.mjs",
        "probe-modules/probe-a/boilerplate.mjs",
        "entry.mjs",
        "config/probe.json",
        "probe-modules/probe-a",
    ];
    const tree = scratchTree({
        "probe-modules/probe-a/listeners.mjs": "export default function () {}\n",
        "probe-modules/probe-a/boilerplate.mjs": "export default function () {}\n",
        "probe-modules/probe-b/module@worker.mjs": "export default function () {}\n",
        "probe-modules/probe-b/module.md": "# probe\n",
    });
    try {
        const roots = [tree.root];
        // Every trigger is its own reason, and one trigger makes the whole set full, a scoped path included.
        const result = await plan([...full, "probe-modules/probe-b/module@worker.mjs"], { roots });
        expectAction("full triggers", result, "full");
        full.forEach((file, i) => expectFull(file, result, i));
        expectThreads("a scoped path beside them", result, full.length, ["worker"]);
        const named = result.reasons.length === full.length && result.reasons.every((r, i) => r.startsWith(full[i] + ": "));
        if (!named) throw new Error("each trigger must be a reason: " + JSON.stringify(result.reasons));
        if (result.waves.length !== 0) throw new Error("a full restart plans no waves: " + JSON.stringify(result.waves));

        // A loader change stays scoped: the aid loader loads on servers threads only.
        const loaders = await plan(["@boilerplate-loaders/aid/module@servers.mjs", "@boilerplate-loaders/selftest/module.mjs"]);
        expectAction("loader modules", loaders, "scoped");
        expectThreads("aid loader", loaders, 0, ["admin"]);
        expectThreads("selftest loader", loaders, 1, ALL);
        // Documentation only: nothing to restart.
        expectAction("module.md", await plan(["probe-modules/probe-b/module.md"], { roots }), "none");
        // The framework documentation, the changelog every change adds included, is no reason for a full
        // restart, while @boilerplate/ code beside it still is.
        const docs = await plan(["@boilerplate/documentation/changelog/2026-11-10/x.txt", "@boilerplate/documentation.md", "probe-modules/probe-b/module@worker.mjs"], { roots });
        expectAction("framework documentation", docs, "scoped");
        expectThreads("changelog entry", docs, 0, []);
        expectThreads("@boilerplate/documentation.md", docs, 1, []);
        expectAction("@boilerplate/ code beside the documentation", await plan(["@boilerplate/documentation/x.txt", "@boilerplate/tooling/reload.sh"]), "full");
        // Usage errors are refused, each named, not guessed.
        const bad = ["@system-modules/no-such-module-probe", "../outside.mjs", "@system-modules"];
        const refused = await plan(bad);
        const eachNamed = refused.exit === 2 && bad.every((b) => refused.stderr.includes(b + ": "));
        if (!eachNamed) throw new Error("usage errors must exit 2 and name each path, got " + JSON.stringify(refused));
    } finally {
        tree.dispose();
    }

    // Incomplete reader discovery: one reader of probe-bits cannot be parsed, so whether its thread hosts
    // the folder is unknown. The valid worker reader alone must not make a worker-only scope.
    const broken = scratchTree({
        "probe-modules/probe-good/module@worker.mjs": 'export default async function () {\n    await ß.loadModulesFolderFunctions("probe-bits");\n}\n',
        "probe-modules/probe-bad/module@admin.mjs": 'export default async function () {\n    await ß.loadModulesFolderFunctions("probe-bits"\n',
        "probe-modules/probe-data/probe-bits/x.mjs": "export default {};\n",
    });
    try {
        const result = await plan(["probe-modules/probe-data/probe-bits/x.mjs"], { roots: [broken.root] });
        expectAction("unparseable reader", result, "full");
        const named = result.reasons.some((r) => r.startsWith("reader discovery incomplete: ") && r.includes("probe-bad"));
        if (!named) throw new Error("the unreadable reader must be named as the reason: " + JSON.stringify(result.reasons));
    } finally {
        broken.dispose();
    }
}

export const isolated = "The planner reads the project in a child process with its own registry and scratch modules.";
