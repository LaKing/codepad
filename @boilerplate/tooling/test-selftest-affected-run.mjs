#!/usr/bin/env node
// @DOC Offline regression of the dispatch of tests.sh --affected over fake threads with the real reply framing: preview equals dispatch, every reply that proves nothing, what changes before the first request, and missing services.
import assert from "node:assert/strict";
import { readReply } from "./selftest-dispatch.mjs";
import { parseResult } from "./stage-selftest-evidence.mjs";
import { RECEIPT, runCases } from "./test-selftest-affected-cases.mjs";

const VIEW = "app-modules/view/module.mjs";

await runCases(
    {
        // An empty change runs the guard only. A preview calls no test and changes no file.
        async empty({ app, run, proof, files }) {
            const before = files();
            const preview = await app.plan();
            assert.deepEqual([preview.status, preview.json.plan.status, preview.json.plan.byThread], [0, "empty", { worker: ["guards/tree"] }]);
            assert.deepEqual([app.calls().executions, files()], [{}, before]);
            const empty = await run();
            assert.deepEqual([empty.status, empty.json.outcome, empty.json.execution.passed], [0, "passed", 1]);
            assert.deepEqual(app.calls().executions, { worker: ["guards/tree"] });
            assert.ok(proof(), "a run without a failure keeps the earlier proof");
            for (const filter of ["no-such-test", "constructor"])
                for (const answer of [await app.plan(filter), await run(filter)]) assert.deepEqual([answer.status, answer.json.outcome], [3, "filter-empty"], filter);
            // 01: a missing value is an error and never takes the next option, or a run would start in place of a preview.
            for (const option of ["--baseline", "--state", "--registry", "--extra"]) {
                const answer = await run(option, "--plan");
                assert.deepEqual([answer.status, answer.json.outcome, answer.json.error], [2, "usage", option + " needs a value"]);
            }
            assert.deepEqual(app.calls().executions, {});
        },
        // A local edit: the dispatched pairs are the previewed ones. The task, manual and migration tests cause no call.
        async edit({ app, run }) {
            app.write(VIEW, app.original(VIEW) + "\n");
            const args = ["--extra", "shared", "--skip-heavy"];
            const planned = (await app.plan(...args)).json.plan;
            app.calls();
            app.set("worker", { results: { "view/list": { note: "two rows — (3ms) read" } } });
            const edited = await run(...args);
            const calls = app.calls();
            assert.equal(edited.status, 0, edited.out + edited.err);
            assert.deepEqual(calls.executions, planned.byThread);
            assert.deepEqual(planned.byThread, {
                web: ["shared/everywhere", "shared/single"],
                web2: ["shared/everywhere"],
                worker: ["company/one", "guards/tree", "shared/everywhere", "view/list"],
            });
            assert.equal(edited.json.plan.digest, planned.digest);
            assert.deepEqual([...calls.threads].sort(), ["web", "web2", "worker"]);
            const noted = edited.json.execution.results.find((r) => r.key === "view/list");
            assert.deepEqual([noted.outcome, noted.reason, noted.ms], ["passed", "two rows — (3ms) read", 17]);
            assert.match(edited.err, /worker: PASS view\/list/, "the result lines are on stderr");
            const rules = new Set(planned.skipped.map((s) => s.rule));
            assert.deepEqual([...rules].sort(), ["heavy", "manual-thread", "once", "task-thread"]);
            app.set("worker", { results: {} });
        },
        // The other forms of such a reply, against the two planned keys a/x and a/y. One problem takes the trust from every PASS.
        async readings() {
            const both = "PASS a/x (17ms)\nPASS a/y — a note (3ms) inside (4ms)\n";
            const read = (out, code = 0) => readReply("worker", ["a/x", "a/y"], { out, code, complete: true, results: out.split("\n").map(parseResult).filter(Boolean) });
            const good = read(both + "worker: 2 tests, 0 failed\n... DONE\n");
            assert.deepEqual([good.problems, good.outcomes.get("a/y").text, good.outcomes.get("a/y").ms], [[], "a note (3ms) inside", 4]);
            assert.deepEqual(read("PASS a/x (1ms)\nFAIL a/y — red (1ms)\nworker: 2 tests, 1 failed\n... FAILED\n", 1).problems, []);
            for (const [expected, out, code] of [
                [/no result for a\/x, a\/y/, "worker: 0 tests, 0 failed\n... DONE\n"],
                [/the summary says nothing/, both + "... DONE\n"],
                [/the summary says 3/, both + "PASS\nworker: 3 tests, 0 failed\n... DONE\n"],
                [/more than once for a\/x/, both + "PASS a/x (1ms)\nworker: 3 tests, 0 failed\n... DONE\n"],
                [/answered for a\/z/, both + "PASS a/z (1ms)\nworker: 3 tests, 0 failed\n... DONE\n"],
                [/does not agree with exit 0/, both + "worker: 2 tests, 0 failed\n... FAILED\n"],
                [/does not agree with exit 1/, "PASS a/x (1ms)\nFAIL a/y — red (1ms)\nworker: 2 tests, 1 failed\n... DONE\n", 1],
                [/2 closing lines/, both + "worker: 2 tests, 0 failed\n... FAILED\n... DONE\n"],
                [/exited 1 without a failed test/, both + "worker: 2 tests, 0 failed\n... DONE\n", 1],
                [/\(suite-busy\) busy/, "FAIL (suite-busy) — busy (0ms)\nworker: 1 tests, 1 failed\n... FAILED\n", 1],
            ])
                assert.match(read(out, code).problems.join("\n"), expected);
        },
        // Each reply that proves nothing: exit 1, the tests stay for the next run, the earlier proof is gone.
        async replies({ app, run, prove, fails }) {
            const RAW = {
                "an empty reply": ["", 0],
                "an unrelated key": ["PASS trial/one (17ms)\nworker: 1 tests, 0 failed\n... DONE\n", 0],
                "no closing line": ["PASS guards/tree (17ms)\nworker: 1 tests, 0 failed\n", 0],
                "a failure banner before a success": ["PASS guards/tree (17ms)\nworker: 1 tests, 0 failed\n... FAILED\n... DONE\n", 0],
                "a lost thread": ["connect ECONNREFUSED ipc.socket\n", 1],
            };
            for (const [what, [reply, code]] of Object.entries(RAW)) {
                app.set("worker", { raw: { text: reply, code } });
                prove();
                const answer = await run();
                fails(what, answer, 1, "interrupted");
                assert.deepEqual([answer.json.execution.passed, app.state()], [0, ["worker guards/tree interrupted"]], what);
                assert.ok(answer.json.execution.problems.length > 0, what);
            }
            app.set("worker", { raw: undefined });
            assert.deepEqual([(await run()).status, app.state()], [0, []]);
            // One of three threads fails: the module has not passed, and only that pair stays.
            app.set("web", { results: { "shared/everywhere": { pass: false, error: "only here" } } });
            const one = await run("--extra", "shared");
            fails("one thread of three", one, 1, "failed");
            assert.deepEqual([one.json.execution.modules["app-modules/shared"].passed, app.state()], [false, ["web shared/everywhere failed"]]);
            app.set("web", { results: {} });
            assert.equal((await run()).status, 0);
        },
        // What changes between the plan and the first request stops the run before any test.
        async drift({ app, run, proof }) {
            app.calls();
            for (const [code, status, afterInventory] of [
                ["candidate-changed", 6, { [VIEW]: "export {};\n" }],
                ["candidate-changed", 6, { ".gitignore": "/app-modules/view/module.mjs\n" }],
                ["receipt-changed", 6, { [RECEIPT]: '{"a":1}' }],
                ["service-restarted", 6, { "runtime/fixture/web.json": JSON.stringify({ ...JSON.parse(app.read("runtime/fixture/web.json")), identity: "2:2" }) }],
                ["missing-service", 5, { "runtime/fixture/web.json": JSON.stringify({ ...JSON.parse(app.read("runtime/fixture/web.json")), absent: true }) }],
            ]) {
                const kept = Object.fromEntries([...Object.keys(afterInventory), "runtime/fixture/web.json"].map((file) => [file, app.read(file)]));
                app.set("web", { afterInventory }); // the fake thread read its own file before, so the plan is complete
                const answer = await run();
                for (const [file, content] of Object.entries(kept)) content === null ? app.remove(file) : app.write(file, content);
                assert.deepEqual([answer.status, answer.json.execution.requests, app.calls().executions], [status, 0, {}], code + answer.err);
                assert.ok(answer.json.error.includes("[" + code + "]"), answer.json.error);
                assert.ok(proof(), code);
            }
        },
        // A missing or unready service and an unexplained difference are no success, in the preview too.
        async services({ app, run }) {
            for (const [more, status, outcome] of [
                [{ absent: true }, 5, "missing-service"],
                [{ ready: false }, 5, "missing-service"],
                [{ unregistered: ["shared/everywhere"] }, 4, "incomplete"],
            ]) {
                const kept = app.read("runtime/fixture/web.json");
                app.set("web", more);
                for (const answer of [await app.plan(), await run()]) assert.deepEqual([answer.status, answer.json.outcome], [status, outcome], JSON.stringify(more));
                app.write("runtime/fixture/web.json", kept);
                assert.deepEqual(app.calls().executions, {});
            }
            for (const thread of ["web", "web2", "worker"]) app.set(thread, { absent: true });
            for (const answer of [await app.plan(), await run()]) {
                assert.deepEqual([answer.status, answer.json.outcome, answer.json.error], [5, "missing-service", "web is absent; web2 is absent; worker is absent"]);
                assert.deepEqual([answer.json.plan.status, answer.json.plan.byThread], ["empty", { worker: ["guards/tree"] }], "the plan of the source is still there");
            }
            for (const thread of ["web", "web2", "worker"]) app.set(thread, { absent: false });
            app.calls();
            // A migration that is still pending registers its test, so the same plan holds it.
            app.set("worker", { unregistered: [], results: { "2026-01-01-move/moved": { pass: false, error: "half" } } });
            const migration = await run("--extra", "2026-01-01-move");
            assert.deepEqual([migration.status, app.calls().executions.worker], [1, ["2026-01-01-move/moved", "guards/tree"]]);
            // When the migration is complete, nothing can run the test again, so its failure does not stay for ever.
            app.set("worker", { unregistered: ["2026-01-01-move/moved"], results: {} });
            assert.deepEqual(app.state(), ["worker 2026-01-01-move/moved failed"]);
            assert.deepEqual([(await run()).status, app.state()], [0, []]);
        },
    },
    "test-selftest-affected-run OK",
);
