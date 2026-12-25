#!/usr/bin/env node
// @DOC Offline regression of the plan of tests.sh --affected: the owner's table of what a change runs, the stored results, what the rule does not cover, and scope that cannot be bounded. No service runs here, so each usable plan ends as missing-service (5).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { moduleContent } from "./module-content.mjs";
import { inputsOf, RESULTS_SCHEMA } from "./module-results.mjs";
import { DOCUMENTATION_TESTS } from "./selftest-plan.mjs";
import { GUARDS, GUIDE, MODULES as A, planner } from "./test-selftest-affected-cases.mjs";
import { createApp, PROJECT } from "./test-selftest-affected-fixture.mjs";
import { loadParser } from "./import-specifiers.mjs";
import { spawnSync } from "node:child_process";

const parser = loadParser();
if (parser === null) process.exit(spawnSync(process.execPath, ["--expose-internals", import.meta.filename], { stdio: "inherit" }).status ?? 1);

const app = createApp("plan");
try {
    const { keys, decision, changed, edit } = await planner(app);
    // The table of the planner names real tests and a real guide: a renamed one would silently check nothing.
    for (const key of Object.keys(DOCUMENTATION_TESTS)) {
        const file = "@system-modules/" + key.replace("/", "/selftest@worker/") + ".mjs";
        assert.ok(fs.existsSync(path.join(PROJECT, file)), file);
    }
    assert.ok(fs.existsSync(path.join(PROJECT, GUIDE)), GUIDE);
    // 1. Nothing changed: only the tree-wide guard, also for the modules without a stored result.
    const nothing = await changed("nothing", {}, []);
    assert.deepEqual([nothing.status, nothing.json.outcome, nothing.json.plan.status], [5, "missing-service", "empty"]);
    assert.equal(nothing.json.error, "web is absent; web2 is absent; worker is absent");
    assert.equal((await app.plan()).json.plan.digest, nothing.json.plan.digest, "the same inputs give the same plan");

    // 2. The owner's table.
    const DATABASE = ["database/rows", "view/list", "view/slow", "billing/stored"];
    const code = await changed("the code of database", edit(A + "database/module.mjs"), DATABASE);
    assert.deepEqual([code.json.plan.status, decision(code, "company"), decision(code, "invoice")], ["selected", "outside", "outside"]);
    assert.deepEqual(code.json.plan.modules[A + "billing"].reasons, ["the test dependency app-modules/database changed", "no stored result"]);
    assert.deepEqual(code.json.plan.byThread, { worker: ["billing/stored", "database/rows", ...GUARDS, "view/list", "view/slow"] });
    await changed("the tests of view", edit(A + "view/selftest@worker/list.mjs"), ["view/list", "view/slow"]);
    await changed("a data file of a module", { [A + "database/documents/seeds/rows.json"]: "[1]" }, DATABASE);
    await changed("a new module", { [A + "fresh/selftest@worker/first.mjs"]: "export default async function () {}\n" }, ["fresh/first"]);
    // Documentation alone runs only the tests that read the changed file, also when a checkpoint stepped the version beside it.
    const step = { version: "0.1.2\n", "@boilerplate/version": "0.1.2\n" };
    const entry = { "@boilerplate/documentation/changelog/2026-01-01/x.txt": "text\n" };
    for (const [files, expected] of [
        [{ [A + "company/module.md"]: "# company - other\n" }, ["tester@dev/offline-gates"]],
        [{ [A + "company/module.md"]: "# company - other\n", ...step, ...entry }, ["tester@dev/offline-gates"]],
        [{ [A + "company/skills/use/SKILL.md"]: "text\n" }, ["documentation/skill-linker"]],
        [{ [GUIDE]: "text\n" }, ["selftest-cli/incremental-selftests-offline"]],
        [{ "@boilerplate/documentation.md": "text\n", ...entry }, []],
    ]) {
        const documents = await changed("documentation", files, null);
        assert.deepEqual([keys(documents), documents.json.plan.status, documents.json.plan.change.documentationOnly], [expected, "selected", true], Object.keys(files).join());
    }
    const mixed = await changed("documentation and a module", { [A + "company/module.md"]: "# x\n", ...edit(A + "invoice/module.mjs") }, [
        "invoice/one",
        "tester@dev/offline-gates",
    ]);
    assert.equal(mixed.json.plan.change.documentationOnly, false);
    await changed("the guide beside another module", { [GUIDE]: "text\n", ...edit(A + "invoice/module.mjs") }, ["invoice/one", "selftest-cli/incremental-selftests-offline"]);
    // The step of a checkpoint does not make the scope unknown. The plan names it and starts nothing for it.
    const stepped = await changed("a module and a stepped version", { ...edit(A + "database/module.mjs"), ...step }, DATABASE);
    assert.deepEqual([stepped.json.plan.status, stepped.json.plan.change.uncovered.map((u) => u.path)], ["selected", ["@boilerplate/version", "version"]]);
    const rules1 = await changed("the exclusions of the checksums", { ".gitignore": "/app-modules/view/module.mjs\n" }, ["view/list", "view/slow", "company/one"]);
    assert.deepEqual(rules1.json.plan.change.uncovered, [{ kind: "root", path: ".gitignore" }]);
    // A stored result that somebody added is no change of the source.
    assert.equal((await changed("a stored result", { [A + "view/testresults.json"]: "{}" }, [])).json.plan.status, "empty");
    // Only the file at the root of a module is one. The same name elsewhere is a file like each other, on both sides of a rename.
    const CONFIG = "config/testresults.json";
    const feature = { [CONFIG]: '{"feature":true}' };
    const paths = (answer) => [answer.json.plan.status, answer.json.plan.change.uncovered.map((u) => u.path)];
    assert.deepEqual(paths(await changed("a configuration with that name", feature, [])), ["selected", [CONFIG]]);
    const nested = A + "view/include/testresults.json";
    assert.deepEqual(paths(await changed("a data file with that name", { [nested]: "{}" }, [])), ["selected", [nested]]);
    for (const [from, to] of [
        [CONFIG, A + "view/testresults.json"],
        [A + "view/testresults.json", CONFIG],
    ]) {
        app.write(from, feature[CONFIG]);
        app.write("runtime/b/renamed", (await app.run("--inspect", "snapshot")).out);
        app.remove(from);
        const moved = await changed("a rename to " + to, { [to]: feature[CONFIG] }, [], "--baseline", path.join(app.root, "runtime/b/renamed"));
        assert.deepEqual(paths(moved), ["selected", [CONFIG]], "renamed from " + from);
    }
    app.remove(A + "company/module.mjs");
    assert.deepEqual(keys(await app.plan()), ["company/one", ...GUARDS, "invoice/one"].sort(), "a deleted file of company");
    app.write(A + "company/module.mjs", app.original(A + "company/module.mjs"));

    // 3. A valid stored result leaves a module of the scope out. A changed core makes it invalid and starts nothing.
    const store = (module, tests, threads = ["worker"]) => {
        const record = { schema: RESULTS_SCHEMA, module, ...inputsOf(moduleContent(app.root, parser), module, "development"), verifiedAt: "2026-12-16T00:00:00.000Z" };
        record.tests = Object.fromEntries(tests.map((key) => [key, { result: "pass", threads, ms: 1 }]));
        app.write(module + "/testresults.json", JSON.stringify(record));
    };
    const CHANGE = edit(A + "database/module.mjs");
    for (const [file, text] of Object.entries(CHANGE)) app.write(file, text);
    store(A + "view", ["view/list", "view/slow"]);
    store(A + "billing", []);
    const valid = await changed("a valid result of view", CHANGE, ["database/rows", "billing/stored"]);
    assert.deepEqual([decision(valid, "view"), decision(valid, "billing")], ["valid", "run"]);
    assert.match(valid.json.plan.modules[A + "billing"].reasons.join(), /no stored pass for billing\/stored on worker/);
    // shared/everywhere runs on three threads, so a pass on one of them is not enough.
    const SHARED = edit(A + "shared/module.mjs");
    for (const [file, text] of Object.entries(SHARED)) app.write(file, text);
    const everywhere = ["shared/everywhere", "shared/single"];
    store(A + "shared", everywhere);
    const narrow = await changed("a result of shared from worker only", SHARED, everywhere);
    assert.match(narrow.json.plan.modules[A + "shared"].reasons.join(), /no stored pass for shared\/everywhere on web, shared\/everywhere on web2, shared\/single on web$/);
    for (const [file, text] of Object.entries(SHARED)) app.write(file, text);
    store(A + "shared", everywhere, ["web", "web2", "worker"]);
    assert.equal(decision(await changed("a result of shared from each thread", SHARED, []), "shared"), "valid");
    app.remove(A + "shared/testresults.json");
    const core = { "@boilerplate/core/kernel.mjs": "export const a = 1;\n" };
    const stale = await changed("a changed core and database", { ...CHANGE, ...core }, DATABASE);
    assert.match(stale.json.plan.modules[A + "view"].reasons.join(), /the core changed/);
    const onlyCore = await changed("a changed core", core, []);
    assert.deepEqual([onlyCore.json.plan.status, onlyCore.json.plan.change.core, onlyCore.json.plan.fallbacks], ["selected", true, []]);
    app.write(A + "view/testresults.json", "{ damaged");
    assert.match((await changed("a damaged result", CHANGE, DATABASE)).json.plan.modules[A + "view"].reasons.join(), /unreadable/);
    for (const name of ["view", "billing"]) app.remove(A + name + "/testresults.json");

    // 4. What the module rule does not cover is named, never counted as tested or as no change.
    const outside = { "config/app.json": '{"a":1}', "@boilerplate/tooling/x.sh": "", "@boilerplate/tooling/x.allow.txt": "" };
    const named = await changed("configuration and a tool", outside, []);
    assert.equal(named.json.plan.status, "selected");
    assert.deepEqual(
        named.json.plan.change.uncovered.map((u) => u.path),
        ["@boilerplate/tooling/x.allow.txt", "@boilerplate/tooling/x.sh", "config/app.json"],
    );
    for (const [file, text] of Object.entries(outside)) app.write(file, text);
    const text = (await app.run("--affected", "--plan", "--explain")).out;
    assert.match(text, /not covered by the module rule, add the tests that need it with --extra[\s\S]*config\/app\.json \(config\)/);
    assert.match(text, /instance data \(records, stored definitions\): not compared/);
    app.write("config/app.json", "{}");
    for (const file of ["x.sh", "x.allow.txt"]) app.remove("@boilerplate/tooling/" + file);
    const data = await changed("snapshots of the data that cannot be read", {}, [], "--baseline-resources", path.join(app.tmp, "none"), "--resources", path.join(app.tmp, "none"));
    assert.deepEqual([data.json.plan.status, data.json.plan.change.data.uncertainties.length], ["selected", 2]);

    // 5. Scope that cannot be bounded: a full run with its reason.
    const FULL = [
        "billing/stored",
        "company/one",
        "database/rows",
        "invoice/one",
        "selftest-cli/incremental-selftests-offline",
        "shared/everywhere",
        "shared/single",
        "tester@dev/offline-gates",
        "view/list",
        "view/slow",
    ];
    const root = await changed("a file that no module owns", { "Dev.mjs": "export default 1;\n" }, FULL);
    assert.deepEqual([root.json.plan.status, root.json.plan.fallbacks[0].code], ["full", "unmapped-change"]);
    app.write(A + "company/run/x.mjs", "export default (\n");
    assert.match((await app.plan()).json.plan.fallbacks[0].reason, /app-modules\/company\/run\/x\.mjs does not parse/);
    app.remove(A + "company/run");
    const snapshot = JSON.parse(app.read("runtime/selftest-affected/baseline.json"));
    const baselines = {
        none: ["absent-baseline"],
        text: ["incompatible-baseline"],
        "no-content": ["baseline-without-modules"],
        receipt: ["unknown-prior-config"],
        damaged: ["incompatible-baseline"],
    };
    app.write("runtime/b/text", "{ no json");
    app.write("runtime/b/no-content", JSON.stringify({ ...snapshot, content: undefined }));
    app.write(
        "runtime/b/receipt",
        JSON.stringify({ schema: 1, rootFiles: ["Dev.mjs"], files: Object.fromEntries(Object.entries(snapshot.files).filter(([file]) => !file.startsWith("config/"))) }),
    );
    app.write("runtime/b/damaged", JSON.stringify({ ...snapshot, content: { core: "x", modules: { "app-modules/view": {} } } }));
    for (const [name, codes] of Object.entries(baselines)) {
        const answer = await changed("baseline " + name, {}, FULL, "--baseline", path.join(app.root, "runtime/b", name));
        assert.deepEqual([answer.status, answer.json.plan.status, answer.json.plan.fallbacks.map((f) => f.code)], [5, "full", codes]);
    }
    const forced = await changed("--full", {}, FULL, "--full");
    const names = (await app.run("--affected", "--plan", "--full")).out.match(/^modules that run \((\d+)\): (.*)$/m);
    assert.deepEqual([names[1], names[2].split(", ").includes(A + "invoice")], ["10", true], "the text of a full plan names its modules");
    assert.deepEqual(
        forced.json.plan.fallbacks.map((f) => f.code),
        ["forced-full"],
    );

    // 6. Registrations that no request can reach are named with their rule.
    const rules = Object.groupBy(forced.json.plan.skipped, (s) => s.rule);
    assert.deepEqual(Object.keys(rules).sort(), ["manual-thread", "once", "pending-migration", "task-thread"]);
    assert.deepEqual(
        rules.once.map((s) => s.thread),
        ["web2"],
    );
    assert.deepEqual(
        rules["pending-migration"].map((s) => s.key),
        ["2026-01-01-move/moved"],
    );
    const heavy = await changed("a heavy test that is left out", edit(A + "view/module.mjs"), ["company/one", "view/list"], "--skip-heavy");
    assert.deepEqual(
        heavy.json.plan.skipped.map((s) => [s.key, s.rule]),
        [["view/slow", "heavy"]],
    );

    process.stdout.write("test-selftest-affected-plan OK\n");
} finally {
    await app.close();
}
