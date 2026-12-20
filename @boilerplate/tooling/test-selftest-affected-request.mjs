#!/usr/bin/env node
// @DOC Offline regression of what a request of tests.sh --affected can say: --extra, filters and what they leave out, refused options, a registry that cannot be used, and the exit codes. No service runs here, so each usable plan ends as missing-service (5).
import assert from "node:assert/strict";
import path from "node:path";
import { MODULES as A, planner } from "./test-selftest-affected-cases.mjs";
import { createApp } from "./test-selftest-affected-fixture.mjs";

const app = createApp("request");
try {
    const { keys, decision, changed, edit } = await planner(app);
    // --extra adds, a filter narrows, and each refused request is one document with its own exit code.
    for (const extra of ["=company/one", "company", A + "company", "company/"]) await changed("--extra " + extra, {}, ["company/one"], "--extra", extra);
    await changed("--extra with a thread", {}, ["shared/everywhere"], "--extra", "web2");
    const single = await changed("--extra with one of two tests", {}, ["company/one", "view/list"], "--extra", "=view/list", "--extra", "company");
    assert.deepEqual([decision(single, "view"), decision(single, "company"), decision(single, "invoice")], ["part", "run", "outside"]);
    assert.equal(single.json.plan.modules[A + "view"].reasons[0], "required by --extra =view/list");
    const narrowed = await app.plan("=database/rows", "--extra", "database", "--extra", "company");
    assert.deepEqual([keys(narrowed), narrowed.json.plan.summary.filteredOut], [["database/rows"], 3]);
    // A filter changes the decision of each module that it touches, and hides no skip.
    const filtered = await changed("a filter beside a changed module", edit(A + "view/module.mjs"), null, "--skip-heavy", "=guards/tree", "--extra", "database");
    assert.deepEqual(
        [keys(filtered), decision(filtered, "view"), decision(filtered, "database"), decision(filtered, "invoice")],
        [["guards/tree"], "filtered", "filtered", "outside"],
    );
    assert.deepEqual(filtered.json.plan.modules[A + "view"].reasons, ["the filter keeps 0 of its 1 selected tests", "its code changed", "no stored result"]);
    assert.deepEqual([filtered.json.plan.skipped.map((s) => s.key), filtered.json.plan.summary.skipped], [["view/slow"], 1]);
    // A heavy test that the filter leaves out is a skip with its reason, in the list, the count and the text.
    const left = await changed("a filter that leaves a heavy test out", edit(A + "view/module.mjs"), null, "=guards/tree");
    const SLOW = { thread: "worker", key: "view/slow", module: A + "view", rule: "filter", reason: "heavy; the filter leaves it out: 90 s" };
    const { summary } = left.json.plan;
    assert.deepEqual([left.json.plan.skipped, summary.skipped], [[SLOW], 1]);
    assert.equal(summary.selected + summary.skipped + summary.filteredOut + summary.notRequired, summary.registered);
    app.write(A + "view/module.mjs", edit(A + "view/module.mjs")[A + "view/module.mjs"]);
    assert.match((await app.run("--affected", "--plan", "=guards/tree")).out, /skipped, never a pass:\n {2}- worker view\/slow \[filter\] heavy; the filter leaves it out: 90 s/);
    app.write(A + "view/module.mjs", app.original(A + "view/module.mjs"));
    // An unresolved test that the filter hides: the candidate did not change, and the plan is still not empty.
    const failure = { thread: "worker", key: "view/slow", outcome: "failed", reason: "red", run: "r1" };
    app.write("runtime/selftest-affected/state.json", JSON.stringify({ schema: "selftest-affected-state/v1", unresolved: [failure] }));
    const open = await app.plan("=guards/tree");
    assert.deepEqual([open.json.plan.status, keys(open), open.json.plan.unresolved.length, open.json.plan.change.files], ["selected", ["guards/tree"], 1, 0]);
    app.remove("runtime/selftest-affected/state.json");
    const half = await changed("a filter on one test", edit(A + "view/module.mjs"), null, "=view/list");
    assert.deepEqual([decision(half, "view"), half.json.plan.modules[A + "view"].notSent], ["part", [{ key: "view/slow", thread: "worker" }]]);
    assert.match(
        (await app.run("--affected", "--plan", "=guards/tree", "--extra", "view")).out,
        /modules left out by the filter:[\s\S]*app-modules\/view \(2 tests\): the filter keeps 0 of its 2/,
    );
    app.write("runtime/b/text", "{ no json");
    app.write("runtime/b/registry.json", '{"dev":true}');
    for (const [args, status, outcome] of [
        [["--extra", "no-such-module"], 4, "incomplete"],
        [["--registry", path.join(app.root, "runtime/b/registry.json")], 4, "incomplete"],
        [["--registry", path.join(app.root, "runtime/b/text")], 4, "incomplete"],
        [["--no-such-option"], 2, "usage"],
        [["--extra", ""], 2, "usage"],
        [["--extra", "--full"], 2, "usage"],
        [["--state", ""], 2, "usage"],
        [["--state", "a", "--state", "b"], 2, "usage"],
        [["-x"], 2, "usage"],
        [["--toString"], 2, "usage"],
        [[""], 2, "usage"],
    ]) {
        const answer = await app.plan(...args);
        assert.deepEqual([answer.status, answer.json.exitCode, answer.json.outcome], [status, status, outcome], args.join(" "));
    }
    const registry = await app.plan("--registry", path.join(app.root, "runtime/b/registry.json"));
    assert.match(registry.json.plan.incompleteReasons.join("\n"), /has no `threads` object/);
    const inventory = await app.run("--inspect", "inventory", "--registry", path.join(app.root, "runtime/b/registry.json"));
    assert.deepEqual([inventory.status, inventory.json.complete], [1, false]);

    // A run needs its services. Without them it is no success and not the preview from the source.
    const down = await app.run("--affected", "--json");
    assert.deepEqual([down.status, down.json.outcome, down.json.execution.requests], [5, "missing-service", 0]);
    assert.deepEqual(
        down.json.plan.missingServices.map((m) => m.thread),
        ["web", "web2", "worker"],
    );
    assert.equal(app.read("runtime/selftest-affected/state.json"), null);

    process.stdout.write("test-selftest-affected-request OK\n");
} finally {
    await app.close();
}
