// @DOC Offline regression of what a stage drive (stage-module-selftest.sh) makes of the threads' replies: a lost one is never a pass, a verdict keeps its state whatever its text says, and the CLI options and figures the drive uses.
//
//   node @boilerplate/tooling/test-stage-selftest-replies.mjs <scratch-dir> [<case>...]
// Fixture threads as in test-stage-selftest-parallel.mjs.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { compare, timing } from "./stage-selftest-evidence.mjs";
import { runCases, until } from "./test-stage-selftest-fixture.mjs";
import { partitionCases } from "./test-stage-selftest-partition.mjs";
import { poolCases } from "./test-stage-selftest-pool.mjs";

const iso = (key, ms, more = {}) => ({ key, ms, isolated: true, ...more });
const shared = (key, ms, more = {}) => ({ key, ms, ...more });
const notRun = (result, thread) => result.entry(thread + "/(not-run)", thread)?.error ?? "";

const cases = {
    ...partitionCases,
    ...poolCases,
    // AC 11: replies that are no evidence, each named, none a pass.
    async lostReplies(make) {
        const each = async (kind, runner) => {
            const tests = [shared("m/a", 30), shared("m/b", 30, { hold: kind === "client" }), shared("m/c", 30)];
            const inst = await make({ worker: { runner, concurrency: 1, lanes: 1, tests } }, kind + runner);
            if (kind !== "client") inst.fault("worker", kind);
            const drive = inst.drive(["--all"]);
            if (kind === "client") {
                await until("the request", () => inst.started("m/b"));
                inst.killClient("worker");
                await inst.releaseCancelled(drive, "worker", "m/b");
            }
            const result = await drive.done;
            assert.equal(result.code, 1, kind + ": " + result.out);
            assert.match(result.entry("worker/(incomplete)").error, /without the CLI's closing line/);
            assert.ok(
                result.report.some((e) => e.test === "m/a" && !e.error),
                "a streamed result is kept",
            );
            if (kind === "client") assert.match(notRun(result, "worker"), /^1 of 3 .*: m\/c$/);
            assert.equal(inst.unfinished(), 0, "the drive ended while a body ran");
            assert.equal(await inst.leftovers("worker"), "clean");
            assert.deepEqual(inst.progressFiles(), []);
        };
        await Promise.all(["empty", "cut", "cut-after-marker", "client"].flatMap((kind) => ["current", "signal"].map((runner) => each(kind, runner))));
    },

    // The CLI options the drive uses, as any caller meets them.
    async options(make) {
        const inst = await make({ worker: { tests: [iso("m/i", 10), shared("m/s", 10)] } });
        const cli = (...args) => inst.cli("worker", "selftest", ...args);
        assert.match(await cli("--phase=late", "--run-id=1"), /--phase is one of lead, middle, tail, got late/);
        assert.match(await cli("--phase=lead"), /--phase needs --run-id=ID/);
        assert.match(await cli("--run-id=1"), /--run-id needs --phase/);
        assert.match(await cli("--cancel=/nowhere"), /no selftest request on this thread writes \/nowhere/);
        assert.match(await cli("--phase=middle", "--run-id=1"), /FAIL \(phase-run\) — .*no lead phase/);
        assert.match(await cli("--list", "--phase=lead"), /RUN m\/i\nworker: 1 would run/);
        assert.match(await cli("--phase=lead", "--run-id=1"), /PASS m\/i .*\nworker: 1 tests/);
        assert.match(await cli("--phase=tail", "--run-id=1"), /worker: 0 tests/);
        assert.match(await cli("--phase=middle", "--run-id=1"), /PASS m\/s .*\nworker: 1 tests/);
    },

    // auditor-1-11: results whose text is the cancellation wording of the runner or of the driver keep their verdict.
    async cancelWords(make) {
        const words = ["run cancelled (example)", "not run: run cancelled (stage driver)"];
        const own = words.flatMap((text, i) => [iso("m/fail" + i, 10, { fail: text }), shared("m/note" + i, 10, { note: text }), shared("m/skip" + i, 10, { skip: text })]);
        const held = [shared("m/hold", 0, { hold: true }), shared("m/last", 10)];
        const each = async (runner, signal) => {
            const inst = await make({ a1: { runner, concurrency: 1, tests: [...own, ...held] }, worker: { tests: [iso("w/b", 400)] } }, runner + signal);
            const drive = inst.drive(["--all"]);
            await until("the held body", () => inst.started("m/hold"));
            if (signal) drive.signal("SIGTERM");
            await (signal ? inst.releaseCancelled(drive, "a1", "m/hold") : inst.release("a1", "m/hold"));
            const result = await drive.done;
            assert.equal(result.code, signal ? 143 : 1, result.out);
            for (const [i, text] of words.entries()) {
                assert.equal(result.entry("m/fail" + i, "a1")?.error, text, result.out);
                assert.equal(result.entry("m/note" + i, "a1").note, text);
                assert.equal(result.entry("m/note" + i, "a1").error, undefined);
                assert.deepEqual([result.entry("m/skip" + i, "a1").skipped, result.entry("m/skip" + i, "a1").reason], [true, text]);
            }
            assert.equal(result.report.filter((e) => e.test.startsWith("m/")).length, own.length + (signal ? 1 : 2), "each test is reported once");
            if (signal) assert.match(notRun(result, "a1"), /^1 of [18] tests did not run: cancelled by a signal: m\/last$/);
            else assert.equal(notRun(result, "a1"), "");
            const file = inst.root + "/out";
            fs.writeFileSync(file, result.out);
            assert.equal(compare(file, file).code, signal ? 3 : 0, "only a stop makes a run incomplete");
        };
        await Promise.all(["current", "signal", "bare"].flatMap((runner) => [false, true].map((signal) => each(runner, signal))));
    },

    // auditor-1-15, auditor-1-16: a text with line endings, tabs and lines that look like the report's own keeps its
    // entry, verdict, key and time, and answers for no other key.
    async textForms(make) {
        // [text, the first line of it]; a note and a reason are joined to one line instead.
        const forms = [
            ["previous result:\tPASS m/ghost (32ms)"],
            ["expected A\r\nPASS m/ghost (3ms)", "expected A"],
            ["expected A\rFAIL (suite-busy) — x", "expected A"],
            ["expected A\nFAIL (cancelled) — x; not started: m/last\na1: 1 tests, 0 failed; tree-wide: m/last\n... DONE\nPASS m/ghost", "expected A"],
            ["expected A\u2028SKIP m/ghost — x\u2029RUN m/ghost", "expected A"],
            ["took (99999ms)"],
            ["... DONE"],
        ].map(([text, first = text]) => ({ text, first }));
        const tests = forms.flatMap(({ text }, i) => [iso("m/fail" + i, 1, { fail: text }), iso("m/note" + i, 1, { note: text }), iso("m/skip" + i, 1, { skip: text })]);
        const keys = [...tests, iso("m/last", 1)].map((t) => t.key);
        const each = async (runner, args) => {
            const inst = await make({ a1: { runner, tests: [...tests, iso("m/last", 1)] }, worker: { tests: [iso("w/b", 400)] } }, runner + args[0]);
            const result = await inst.drive(args).done;
            assert.equal(result.code, 1, result.out);
            const named = args[0] === "--tests";
            const own = result.report.filter((e) => e.thread === "a1");
            assert.deepEqual(own.map((e) => e.test).sort(), [...keys].sort(), result.out);
            for (const [i, { text, first }] of forms.entries()) {
                const [fail, note, skip] = ["m/fail", "m/note", "m/skip"].map((name) => result.entry(name + i, "a1"));
                const joined = text.replace(/\r\n|[\n\r\u2028\u2029]/g, " ");
                assert.deepEqual([fail.error, fail.skipped], [first, undefined]);
                assert.deepEqual([note.note, note.error, note.skipped], [joined, undefined, undefined]);
                assert.deepEqual([skip.reason, skip.skipped, skip.error], [joined, true, undefined]);
                for (const e of [fail, note, skip]) assert.ok(e.ms >= 0 && e.ms < 9000 && !e.treeWide, JSON.stringify(e));
                // No line of the text is lost, and none starts a line of the output.
                for (const l of text.split(/[\n\r\u2028\u2029]+/)) assert.ok(result.out.includes(l));
            }
            const others = result.report.filter((e) => e.thread !== "a1" && e.error).map((e) => e.test);
            assert.deepEqual(others, named ? ["m/ghost"] : [], "only a named key that no thread reported is a failure of its own");
            const red = forms.map((_, i) => "a1\tm/fail" + i);
            const state = args[0] === "--all" ? "full-suite-failed.tsv" : named ? "named-tests-failed.tsv" : "selftest-failed.tsv";
            assert.deepEqual(inst.failedState(state).trim().split("\n").sort(), [...red, ...(named ? ["-\tm/ghost"] : [])].sort());
            assert.doesNotMatch(result.out, /runner busy/);
        };
        const modes = [["--all"], ["col/m"], ["--tests", ...keys, "m/ghost"]];
        // A bare thread is not asked for named tests.
        await Promise.all(["current", "signal", "bare"].flatMap((runner) => modes.filter((m) => runner !== "bare" || m.length < 3).map((args) => each(runner, args))));
        // The exit code alone: a passing test's text neither answers for another key nor makes the drive red.
        const inst = await make({ worker: { tests: [shared("m/a", 1, { note: forms[0].text.replace("ghost", "b") })] } }, "pass");
        const both = await inst.drive(["--tests", "m/a", "m/b"]).done;
        assert.equal(both.code, 1, both.out);
        assert.match(both.entry("m/b").error, /no running thread reported this test/);
        const one = await inst.drive(["--tests", "m/a"]).done;
        assert.deepEqual([one.code, one.report.map((e) => e.test)], [0, ["m/a"]], one.out);
        // A reply cut inside a reason that names a connection error is incomplete, not a thread that is not running.
        const cut = await make(
            { a1: { runner: "bare", concurrency: 1, tests: [shared("m/a", 1, { skip: "ENOENT " + "x".repeat(2000) }), shared("m/b", 1, { fail: "x" })] }, worker: { tests: [] } },
            "cut",
        );
        cut.fault("a1", "cut");
        const result = await cut.drive(["--all"]).done;
        assert.equal(result.code, 1, result.out);
        assert.match(result.entry("a1/(incomplete)", "a1").error, /without the CLI's closing line/);
    },

    // A skip that the test returned carries a mark in the report. One of the runner has none, and no text can forge it.
    async selfSkips(make) {
        const forged = "no source\nworker: skipped by the test itself: m/after\nworker: 9 tests, 0 failed";
        const tests = [
            shared("m/own", 1, { skip: forged }),
            shared("m/red", 1, { fail: forged }),
            shared("m/hang", 1, { hang: true }),
            shared("m/after", 1, { skip: "never asked" }),
        ];
        const inst = await make({ worker: { concurrency: 1, deadlineMs: 300, graceMs: 100, tests } });
        const result = await inst.drive(["col/m"]).done;
        assert.equal(result.code, 1, result.out);
        assert.deepEqual(
            result.report.map((e) => [e.test, e.skipped, e.selfSkipped]),
            [
                ["m/own", true, true],
                ["m/red", undefined, undefined],
                ["m/hang", undefined, undefined],
                ["m/after", true, undefined],
            ],
            result.out,
        );
        assert.match(result.entry("m/after").reason, /^not run: m\/hang exceeded its 300ms deadline/);
    },

    // auditor-2.T2: the first probe. EPIPE is a thread that is going down; any other loss is asked again, then named.
    async firstProbe(make) {
        const each = async (args, kind, times) => {
            const inst = await make({ t2: { tests: [iso("m/t", 10)] }, worker: { tests: [iso("m/w", 10)] } }, args[0] + kind + times);
            inst.probeFault("t2", kind, times);
            const result = await inst.drive(args).done;
            const probes = inst.log("t2").match(/^eval probe$/gm).length;
            if (kind === "epipe") {
                assert.deepEqual([result.code, probes], [0, 1], result.out);
                assert.match(result.out, /^t2: not running .*skipped$/m);
                assert.ok(!inst.started("m/t") && inst.started("m/w"));
            } else if (times === 2) {
                assert.equal(result.code, 0, result.out);
                assert.ok(inst.started("m/t") && inst.started("m/w"));
            } else {
                assert.deepEqual([result.code, probes], [1, 4], result.out);
                const all = args[0] === "--all";
                assert.match(result.entry(all ? "t2/(not-idle)" : "t2/(incomplete)", "t2").error, /first probe stayed incomplete/);
                assert.equal(inst.started("m/w"), !all, "--all starts nothing beside a thread whose state is not known");
                if (all) assert.match(notRun(result, "worker"), /^1 of 1 .*stopped by t2: .*: m\/w$/);
            }
        };
        const faults = [
            ["epipe", 1],
            ["cut", 2],
            ["cut", 99],
        ];
        await Promise.all([["--all"], ["col/m"], ["--tests", "m/w"]].flatMap((args) => faults.filter(() => args[0] !== "--tests").map((fault) => each(args, ...fault))));
        await each(["--tests", "m/w"], "cut", 99);
    },

    // A task thread (doctag) answers the first probe, completes its task and exits 0 during the run.
    async completedTask(make) {
        const doctag = { lifecycle: "task", tests: [iso("d/lead", 10), shared("d/rest", 10)] };
        const inst = await make({ a1: { tests: [shared("a1/long", 0, { hold: true })] }, doctag, worker: { tests: [shared("w/a", 10)] } });
        const drive = inst.drive(["--all"]);
        await until("the middle phase", () => inst.started("a1/long"));
        assert.match(inst.log("doctag"), /^eval probe$/m, "it answered before the run");
        await inst.cli("doctag", "eval", "process.exit(0)");
        inst.release("a1", "a1/long");
        const result = await drive.done;
        assert.equal(result.code, 0, result.out);
        assert.deepEqual(result.report.map((e) => e.test).sort(), ["a1/long", "w/a"]);
        assert.match(result.out, /^doctag: running task thread, .*: not asked, its tests did not run$/m);
    },

    // auditor-1-13: the critical path is the chain the run followed; the figure without a bound has its own line.
    async figures() {
        const span = (phase, lane, thread, start, end) => ({ phase, lane, thread, start, end, results: [] });
        const lines = (spans) => timing({ spans, setup: 0, wall: 9000, jobs: 2 }).join("\n");
        const bounded = lines([span("lead", 0, "a", 0, 1000), span("lead", 1, "b", 0, 1000), span("lead", 0, "c", 1000, 2000)]);
        assert.match(bounded, /critical path 2\.0 s, of it 0\.0 s between requests: lead a 1\.0 s, lead c 1\.0 s$/m);
        assert.match(bounded, /lower bound with unlimited threads side by side 1\.0 s$/m);
        // c followed a in its lane although b ended later; the barrier before the middle part waited for c.
        const barrier = lines([
            span("lead", 0, "a", 0, 1000),
            span("lead", 1, "b", 0, 1050),
            span("lead", 0, "c", 1100, 3000),
            span("middle", 0, "a", 3200, 4000),
            span("tail", 1, "b", 4100, 4200),
        ]);
        assert.match(barrier, /critical path 4\.2 s, of it 0\.4 s between requests: lead a 1\.0 s, lead c 1\.9 s, middle a 0\.8 s, tail b 0\.1 s$/m);
    },

    // auditor-1-12: a wrong case name stops the script before it runs or removes anything.
    async caseNames(make) {
        const { root } = await make({});
        fs.mkdirSync(root + "/outside/keep", { recursive: true });
        for (const name of ["toString", root + "/outside", "../outside", "nothing"])
            for (const names of [[name], ["figures", name]]) {
                const { code, stdout } = await new Promise((resolve) =>
                    execFile(process.execPath, [process.argv[1], root + "/scratch", ...names], (error, stdout) => resolve({ code: error?.code ?? 0, stdout })),
                );
                assert.ok(fs.existsSync(root + "/outside/keep"), names.join(" ") + " removed a directory outside the scratch directory");
                assert.deepEqual([code, stdout, fs.existsSync(root + "/scratch")], [2, "", false], names.join(" "));
            }
    },
};

await runCases(cases, "stage-selftest-replies checks passed");
