// @DOC Pins reload-plan.mjs's wave order and task policy: dependency order across services and tasks, completed tasks re-run, a running task refused, the tester only on request.
//
// A completed task holds no process, but its product (a build, the docs) was made by the old code, so
// a task in the set is re-run, never skipped. A running one would be killed mid-run, so the reload is
// refused before anything restarts. The tester's run is the full selftest sweep, which must not overlap
// the module selftests the reload prepares (verify.sh, wait_for_boot_selftests): it is re-run only with
// --with-tester, and says so.

import { expectAction, plan, scratchTree } from "../harness/reload-plan-fixture.mjs";

const PROD_THREADS = {
    proxy: { lifecycle: "essential", roles: {} },
    worker: { lifecycle: "service", roles: { documentation: {} } },
    admin: { lifecycle: "service", dependency: ["worker", "builder"], roles: { servers: { port: 8001, build: "admin" } } },
    builder: { lifecycle: "task", roles: { builder: {} } },
    doctag: { lifecycle: "task", dependency: "builder", roles: { documentation: {} } },
    tester: { lifecycle: "task", exit: "self", roles: {} },
};

function expectWaves(name, result, want) {
    if (JSON.stringify(result.waves) !== JSON.stringify(want)) throw new Error(name + ": expected waves " + JSON.stringify(want) + ", got " + JSON.stringify(result.waves));
}

function stateOf(result, thread) {
    return result.tasks.find((t) => t.thread === thread)?.state;
}

export default async function reloadPlanTasks() {
    const files = ["module@worker.mjs", "module@admin.mjs", "module@builder.mjs", "module@doctag.mjs", "module@tester.mjs", "module@probeapi.mjs"];
    const tree = scratchTree(Object.fromEntries(files.map((f) => ["probe-modules/probe-tasks/" + f, "export default function () {}\n"])));
    try {
        const roots = [tree.root];
        const registry = { dev: false, threads: PROD_THREADS };
        const paths = files.slice(0, 5).map((f) => "probe-modules/probe-tasks/" + f);

        const result = await plan(paths, { roots, registry });
        expectAction("tasks", result, "scoped");
        expectWaves("dependency order first: admin waits for the builder task", result, [["worker"], ["builder"], ["admin"], ["doctag"]]);
        if (stateOf(result, "builder") !== "rerun" || stateOf(result, "doctag") !== "rerun") throw new Error("completed tasks must be re-run: " + JSON.stringify(result.tasks));
        if (stateOf(result, "tester") !== "deferred") throw new Error("the tester must be deferred by default: " + JSON.stringify(result.tasks));
        if (!result.tasks.find((t) => t.thread === "builder").note.includes("stops the whole application")) throw new Error("a task re-run must state its hazard");

        expectWaves("--with-tester", await plan(paths, { roots, registry, extra: ["--with-tester"] }), [["worker"], ["builder"], ["admin"], ["doctag"], ["tester"]]);

        const refused = await plan(paths, { roots, registry, extra: ["--running", "doctag"] });
        expectAction("running task", refused, "refused");
        if (refused.waves.length !== 0 || !refused.reasons[0].includes("doctag")) throw new Error("a running task refuses the whole reload: " + JSON.stringify(refused));

        // A service that depends on the tester: with --with-tester the tester is a restarted dependency like
        // any other, so it goes first; without it the tester is not restarted and orders nothing.
        const onTester = { dev: false, threads: { ...PROD_THREADS, probeapi: { lifecycle: "service", dependency: "tester", roles: {} } } };
        const both = [paths[4], "probe-modules/probe-tasks/module@probeapi.mjs"];
        expectWaves("a service waits for the tester", await plan(both, { roots, registry: onTester, extra: ["--with-tester"] }), [["tester"], ["probeapi"]]);
        expectWaves("a deferred tester orders nothing", await plan(both, { roots, registry: onTester }), [["probeapi"]]);

        // A running task OUTSIDE the set does not matter.
        expectAction("unrelated running task", await plan([paths[0]], { roots, registry, extra: ["--running", "doctag"] }), "scoped");
    } finally {
        tree.dispose();
    }
}

export const isolated = "The planner reads the project in a child process with its own registry and scratch modules.";
