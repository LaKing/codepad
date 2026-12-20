// @DOC Pins reload-plan.mjs's module-to-thread mapping: exact thread sets, loader availability, and every reader of a directory counted.
/* global ß */
//
// AC "restart exactly the threads that host the change". Exact means equality, never inclusion: a
// superset restarts threads for nothing, a subset leaves old code running. The probe modules live in a
// scratch root beside the project, so they are mapped by the project's REAL loaders and registries;
// the real-tree cases name framework modules the application composes (the aid loader is servers-only
// because its entry is aid/module@servers.mjs, not because a table says so).

import { existsSync, readdirSync, rmSync } from "fs";
import path from "path";
import { ALL, expectFull, expectThreads, plan, scratchTree } from "../harness/reload-plan-fixture.mjs";

const READS = (folder) => 'export default async function () {\n    await ß.loadModulesFolderFunctions("' + folder + '");\n}\n';

async function expectAll(cases, roots) {
    const result = await plan(cases.map(([file]) => file), { roots });
    cases.forEach(([file, want], i) => (want === "full" ? expectFull(file, result, i) : expectThreads(file, result, i, want)));
    return result;
}

export default async function reloadPlanMapping() {
    const real = [
        ["@ai-modules/user-aid/aid/user-account.mjs", ["admin"]],
        ["@ai-modules/assistant/module@worker.mjs", ["worker"]],
        ["@admin-modules/admin-assistant/run@servers/expireAssistantConversations.mjs", ["admin"]],
        ["@ai-modules/chats/vue.sh", ["builder"]],
        ["@system-modules/selftest-cli/selftest@worker/reload-plan-mapping.mjs", ["worker"]],
        ["@system-modules/playwright/tooling/browser-check.sh", []],
        // A directory argument maps through the files in it, never through the module footprint.
        ["@system-modules/selftest-cli/selftest@worker", ["worker"]],
        ["@ai-modules/user-aid/aid", ["admin"]],
    ];
    for (const [file] of real) if (!existsSync(path.join(ß.CWD, file))) throw new Error("fixture file missing from the tree: " + file);
    // The case the every-reader rule was written for, where the application composes it: minew/module.mjs
    // reads beacon-sensors/ unconditionally next to two sensor-only readers.
    const beacons = path.join(ß.CWD, "@sensor-modules/minew/beacon-sensors");
    if (existsSync(beacons)) real.push(["@sensor-modules/minew/beacon-sensors/" + readdirSync(beacons)[0], ALL]);
    const result = await expectAll(real, []);
    const beaconReaders = existsSync(beacons) ? result.args.at(-1).readers : null;
    if (beaconReaders && beaconReaders.length < 3) throw new Error("beacon-sensors: every reader must be listed: " + JSON.stringify(beaconReaders));

    const tree = scratchTree({
        // Two readers with DIFFERENT thread sets: the union, exactly.
        "probe-modules/probe-a/module@sensor.mjs": READS("probe-dir"),
        "probe-modules/probe-b/module@admin.mjs": READS("probe-dir"),
        "probe-modules/probe-c/probe-dir/x.mjs": "export default {};\n",
        // An unconditional reader beside a targeted one: every thread.
        "probe-modules/probe-d/module.mjs": READS("probe-wide"),
        "probe-modules/probe-e/module@sensor.mjs": READS("probe-wide"),
        "probe-modules/probe-f/probe-wide/x.mjs": "export default {};\n",
        // Loader directories and suffixes through the real loaders.
        "probe-modules/probe-g/hooks/probe@worker.mjs": "export default function () {}\n",
        "probe-modules/probe-g/fun/probe@worker.mjs": "export default function () {}\n",
        "probe-modules/probe-g/run@servers/probe.mjs": "export default function () {}\n",
        "probe-modules/probe-g/documents/probe.json": "{}\n",
        "probe-modules/probe-h/module@worker.mjs": "export default function () {}\n",
        "probe-modules/probe-h/include/helper.mjs": "export default {};\n",
        "probe@sensor-modules/probe-i/module.mjs": "export default function () {}\n",
        "probe-modules/probe-j@prod/module.mjs": "export default function () {}\n",
        "probe-modules/probe-k/undeclared/x.mjs": "export default {};\n",
        // A build's frontend, at any depth: the builder and the thread that serves the build. A channel directory belongs
        // to one build. A file another module imports runs on the importer's thread too.
        "probe-modules/probe-l/admin.vue/Probe.vue": "<template><div /></template>\n",
        "probe-modules/probe-l/admin.vue/parts/deep/Part.vue": "<template><div /></template>\n",
        "probe-modules/probe-l/unbuilt.vue/Probe.vue": "<template><div /></template>\n",
        "probe-modules/probe-l/admin.channel/Probe.mjs": "export default function () {}\n",
        "probe-modules/probe-l/unbuilt.channel/Probe.mjs": "export default function () {}\n",
        "probe-modules/probe-l/run@worker/lib.mjs": "export default 1;\n",
        "probe-modules/probe-l/run@sensor/uses.mjs": 'import lib from "../run@worker/lib.mjs";\nexport default () => lib;\n',
        // Readers and footprints in a cycle: probe-p's include/ reads bits-q, probe-q's include/ reads bits-p.
        // Both folders are hosted by the worker (probe-p's entry), whichever is asked first.
        "probe-modules/probe-p/module@worker.mjs": "export default function () {}\n",
        "probe-modules/probe-p/include/reads-q.mjs": READS("bits-q"),
        "probe-modules/probe-p/bits-p/x.mjs": "export default {};\n",
        "probe-modules/probe-q/include/reads-p.mjs": READS("bits-p"),
        "probe-modules/probe-q/bits-q/x.mjs": "export default {};\n",
    });
    try {
        const roots = [tree.root];
        const probes = await expectAll(
            [
                ["probe-modules/probe-c/probe-dir/x.mjs", ["admin", "sensor"]],
                ["probe-modules/probe-f/probe-wide/x.mjs", ALL],
                ["probe-modules/probe-g/hooks/probe@worker.mjs", ["worker"]],
                ["probe-modules/probe-g/fun/probe@worker.mjs", ["worker"]],
                ["probe-modules/probe-g/run@servers/probe.mjs", ["admin"]],
                ["probe-modules/probe-g/documents/probe.json", ALL],
                ["probe-modules/probe-h/include/helper.mjs", ["worker"]],
                ["probe@sensor-modules/probe-i/module.mjs", ["sensor"]],
                ["probe-modules/probe-j@prod/module.mjs", []],
                ["probe-modules/probe-k/undeclared/x.mjs", "full"],
                ["probe-modules/probe-l/admin.vue/Probe.vue", ["admin", "builder"]],
                ["probe-modules/probe-l/admin.vue/parts/deep/Part.vue", ["admin", "builder"]],
                ["probe-modules/probe-l/unbuilt.vue/Probe.vue", ["builder"]],
                ["probe-modules/probe-l/admin.channel/Probe.mjs", ["admin"]],
                ["probe-modules/probe-l/unbuilt.channel/Probe.mjs", []],
                ["probe-modules/probe-l/run@worker/lib.mjs", ["sensor", "worker"]],
                ["probe-modules/probe-g/hooks", ["worker"]],
                ["probe-modules/probe-h/include", ["worker"]],
            ],
            roots,
        );
        if (!probes.args[6].why.includes("footprint")) throw new Error("include/ must be reported as a footprint: " + probes.args[6].why);
        // Order independence: a result reached through a node still in progress is never cached as final.
        const cycle = [
            ["probe-modules/probe-q/bits-q/x.mjs", ["worker"]],
            ["probe-modules/probe-p/bits-p/x.mjs", ["worker"]],
        ];
        await expectAll(cycle, roots);
        await expectAll([...cycle].reverse(), roots);
        // Remove one reader: its threads leave the set.
        rmSync(path.join(tree.root, "probe-modules/probe-b"), { recursive: true });
        await expectAll([["probe-modules/probe-c/probe-dir/x.mjs", ["sensor"]]], roots);
    } finally {
        tree.dispose();
    }
}

export const isolated = "The planner reads the project in a child process with its own registry and scratch modules.";
