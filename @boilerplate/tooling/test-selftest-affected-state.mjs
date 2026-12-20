#!/usr/bin/env node
// @DOC Offline regression of what tests.sh --affected leaves behind: the unresolved tests and the release proof after failures, retries, filters, skips, overlapping runs, a damaged state file and a signal.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { PROOF, runCases, until } from "./test-selftest-affected-cases.mjs";
import { PROJECT } from "./test-selftest-affected-fixture.mjs";

const STATE = "runtime/selftest-affected/state.json";
const VIEW = "app-modules/view/module.mjs";

// Starts a run and waits until the thread holds its request, which `calls` matches in the log of the fake threads.
async function held(app, calls, ...args) {
    app.calls();
    app.remove("runtime/fixture/released");
    const child = app.start("--affected", "--json", ...args);
    const ended = app.ended(child, ["--json"]);
    ended.catch(() => {}); // the case reads it later
    await until("the held request", () => calls.test(app.read("runtime/fixture/calls.log") ?? ""));
    return { child, ended };
}

await runCases(
    {
        // The sequence of note 001: a failure with an older proof, a retry without a result, an exact retry that passes.
        async retry({ app, run, proof, prove, fails }) {
            app.write(VIEW, app.original(VIEW));
            app.set("worker", { results: { "invoice/one": { pass: false, error: "fixture error\nsecond line", stack: "at x" } } });
            const red = await run("--extra", "=invoice/one");
            fails("a failure", red, 1, "failed");
            assert.deepEqual(red.json.execution.failed, [{ thread: "worker", key: "invoice/one", reason: "fixture error" }]);
            assert.deepEqual([red.json.execution.modules["app-modules/invoice"].passed, app.state()], [false, ["worker invoice/one failed"]]);
            const zero = { raw: { text: "worker: 0 tests, 0 failed\n\x1b[92m... DONE\x1b[0m\n", code: 0 } };
            app.set("worker", { results: {}, ...zero });
            const again = await run();
            assert.equal(again.json.plan.modules["app-modules/invoice"].decision, "run", "its module did not change and runs again");
            fails("a retry without a result", again, 1, "interrupted");
            assert.ok(app.state().includes("worker invoice/one failed"));
            app.set("worker", { raw: undefined });
            const filtered = await run("guards/");
            assert.deepEqual([filtered.status, filtered.json.outcome, app.state()], [7, "unresolved", ["worker invoice/one failed"]], "a filter that leaves the failure out");
            app.set("worker", { results: { "invoice/one": { pass: undefined, skipped: true, reason: "not now" } } });
            const skipped = await run();
            assert.deepEqual([skipped.status, skipped.json.execution.skipped[0].key, app.state()], [7, "invoice/one", ["worker invoice/one failed"]], "a skip is no pass");
            app.set("worker", { results: {} });
            const exact = await run("=invoice/one");
            assert.deepEqual([exact.status, exact.json.outcome, exact.json.execution.results.map((r) => [r.key, r.outcome])], [0, "passed", [["invoice/one", "passed"]]]);
            assert.deepEqual([app.state(), proof()], [[], false], "a partial run resolves the failure and does not bring the proof back");
            prove();
            assert.deepEqual([(await run()).json.plan.status, proof()], ["empty", true], "a later proof survives a run without a failure");
        },
        // A module stays unresolved until each of its tests passed: a filter on the failed one is not enough, and no skip is.
        async siblings({ app, run, fails }) {
            const skip = { pass: undefined, skipped: true, reason: "no camera" };
            app.set("worker", { results: { "view/list": { pass: false, error: "red" }, "view/slow": skip } });
            fails("one of two", await run("--extra", "view"), 1, "failed");
            assert.deepEqual(app.state(), ["worker view/list failed", "worker view/slow interrupted"]);
            app.set("worker", { results: { "view/slow": skip } });
            const exact = await run("=view/list");
            assert.deepEqual([exact.status, exact.json.outcome, app.state()], [7, "unresolved", ["worker view/slow interrupted"]]);
            assert.deepEqual((await app.plan()).json.plan.byThread.worker, ["guards/tree", "view/list", "view/slow"]);
            const whole = await run();
            assert.deepEqual([whole.status, whole.json.execution.modules["app-modules/view"].passed, app.state()], [7, false, ["worker view/slow interrupted"]], "a skip");
            app.set("worker", { results: {} });
            assert.deepEqual([(await run()).status, app.state()], [0, []], "a pass");
            // A failure of a single test also keeps the ones that the run did not send.
            app.set("worker", { results: { "view/list": { pass: false, error: "red" } } });
            fails("a single test", await run("--extra", "=view/list"), 1, "failed");
            assert.deepEqual(app.state(), ["worker view/list failed", "worker view/slow interrupted"]);
            app.set("worker", { results: {} });
            assert.deepEqual([(await run()).status, app.state()], [0, []]);
        },
        // Two runs side by side: each keeps the failures of the other, and the one that passes cannot bring back the proof that
        // the failure of the other ended.
        async overlap({ app, run, proof, prove }) {
            const hold = (...args) => held(app, /selftest","=invoice/, ...args);
            app.set("worker", { wait: "released" });
            app.set("web", { results: { "shared/single": { pass: false, error: "red" } } });
            const first = await hold("=invoice/one", "--extra", "invoice");
            assert.deepEqual(app.state(), ["worker invoice/one interrupted"]);
            assert.equal((await run("=shared/single", "--extra", "=shared/single")).status, 1);
            const both = app.state();
            assert.ok(both.includes("worker invoice/one interrupted") && both.includes("web shared/single failed"), both.join());
            app.write("runtime/fixture/released", "");
            const passed = await first.ended;
            assert.deepEqual([passed.status, passed.json.outcome], [0, "passed"], passed.out + passed.err);
            assert.ok(!app.state().includes("worker invoice/one interrupted") && app.state().includes("web shared/single failed"), app.state().join());
            assert.equal((await app.plan()).json.plan.modules["app-modules/shared"].decision, "run", "the next run holds the failed module");
            assert.equal(proof(), false, "the failure of the second run ended the proof that the first one held");
            // The other order: the run with the proof is the one that gets the signal.
            app.remove("runtime/selftest-affected/state.json");
            prove();
            app.remove("runtime/fixture/released");
            app.set("worker", { wait: null, hold: true });
            const second = await hold("=invoice/one", "--extra", "invoice");
            assert.equal((await run("=shared/single", "--extra", "=shared/single")).status, 1);
            second.child.kill("SIGTERM");
            assert.equal((await second.ended).status, 1);
            assert.ok(app.state().includes("worker invoice/one interrupted") && app.state().includes("web shared/single failed"), app.state().join());
            assert.deepEqual(fs.readdirSync(path.dirname(path.join(app.root, PROOF))), ["frontend.json"], "no proof and none aside");
            // A full sweep (verify-restart.sh) also ends a proof that a run holds aside.
            app.remove("runtime/selftest-affected/state.json");
            app.set("web", { results: {} });
            app.set("worker", { wait: "released", hold: false });
            prove();
            const third = await hold("=invoice/one", "--extra", "invoice");
            execFileSync("bash", ["-c", 'source "$1" && cd "$2" && bp_begin_tests', "_", path.join(PROJECT, "@boilerplate/tooling/verify-restart.sh"), app.root]);
            app.write("runtime/fixture/released", "");
            assert.deepEqual([(await third.ended).status, proof()], [0, false]);
        },
        // A run beside one that gets killed never brings the proof back: killed before the other ends, or after it, also when the
        // two write different state files.
        async killed({ app, proof, prove }) {
            app.set("worker", { wait: "released-worker" });
            app.set("web", { wait: "released-web" });
            const aside = () => fs.readdirSync(path.dirname(path.join(app.root, PROOF))).filter((name) => name.includes("aside"));
            for (const isKilledFirst of [true, false])
                for (const other of [[], ["--state", path.join(app.root, "runtime/other.json")]]) {
                    const what = JSON.stringify({ isKilledFirst, other: other.length > 0 });
                    for (const file of ["runtime/fixture/released-worker", "runtime/fixture/released-web", "runtime/selftest-affected/state.json", "runtime/other.json"])
                        app.remove(file);
                    prove();
                    const survivor = await held(app, /selftest","=invoice/, "=invoice/one", "--extra", "invoice");
                    const second = await held(app, /selftest","=shared/, "=shared/single", "--extra", "=shared/single", ...other);
                    const kill = async () => {
                        second.child.kill("SIGKILL");
                        await second.ended.catch(() => {}); // it leaves no document
                    };
                    if (isKilledFirst) await kill();
                    app.write("runtime/fixture/released-worker", "");
                    const { status, json } = await survivor.ended;
                    assert.deepEqual([status, json.outcome, proof()], [0, "passed", false], what);
                    if (!isKilledFirst) await kill();
                    assert.deepEqual([proof(), aside()], [false, []], what);
                    if (!other.length) assert.ok(app.state().includes("web shared/single interrupted"), app.state().join());
                    app.write("runtime/fixture/released-web", "");
                }
            // An entry that another run left keeps a later proof away too, also when this run passed.
            prove();
            app.set("worker", { wait: null });
            app.set("web", { wait: null });
            app.write(
                STATE,
                JSON.stringify({
                    schema: "selftest-affected-state/v1",
                    unresolved: [{ thread: "web", key: "shared/single", outcome: "interrupted", reason: "killed", run: "r1" }],
                }),
            );
            assert.equal((await app.run("--affected", "--json", "guards/")).status, 7);
            assert.equal(proof(), false);
        },
        // A state file that says nothing: a full run, and it stays until every test ran.
        async corrupt({ app, run }) {
            app.write(STATE, "{ damaged");
            const corrupt = await run("guards/");
            assert.deepEqual([corrupt.json.plan.fallbacks[0].code, corrupt.status, app.read(STATE)], ["corrupt-state", 7, "{ damaged"]);
            const whole = await run();
            assert.deepEqual([whole.status, whole.json.plan.status, app.state()], [0, "full", []], whole.out.slice(-1500));
            assert.ok(
                whole.json.execution.results.some((r) => r.key === "view/slow"),
                "a heavy test is included",
            );
        },
        // A signal: the thread gets the cancellation, the command waits for its answer, and what did not run is kept.
        async signal({ app, proof, fails }) {
            app.calls();
            app.set("worker", { hold: true });
            const args = ["--affected", "--json", "--extra", "company"];
            const child = app.start(...args);
            const ended = app.ended(child, args);
            await until("the request", () => /selftest","=company/.test(app.read("runtime/fixture/calls.log") ?? ""));
            assert.equal(proof(), false, "the proof is away while tests run, so a kill leaves none");
            assert.deepEqual(app.state(), ["worker company/one interrupted", "worker guards/tree interrupted"], "and the tests are kept already");
            child.kill("SIGTERM");
            const cancelled = await ended;
            fails("a signal", cancelled, 1, "interrupted");
            assert.ok(app.calls().all.some((c) => c.some((a) => a.startsWith("--cancel="))));
            assert.deepEqual(app.state(), ["worker company/one interrupted", "worker guards/tree interrupted"]);
            assert.deepEqual(fs.readdirSync(path.join(app.root, "runtime/selftest-affected")).sort(), ["baseline.json", "state.json"], "no progress file stays");
            // What was interrupted needs a pass as well: a test that skips itself next time stays.
            app.set("worker", { hold: false, results: { "company/one": { pass: undefined, skipped: true, reason: "not now" } } });
            const skipped = await app.run("--affected", "--json");
            assert.deepEqual([skipped.status, skipped.json.outcome, app.state()], [7, "unresolved", ["worker company/one interrupted"]]);
            app.set("worker", { results: {} });
            assert.deepEqual([(await app.run("--affected", "--json")).status, app.state()], [0, []]);
        },
    },
    "test-selftest-affected-state OK",
);
