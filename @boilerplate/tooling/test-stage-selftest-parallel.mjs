// @DOC Offline regression of the whole-suite stage drive (stage-module-selftest.sh --all): overlap and its bound, module order, the stop rule, a thread lost or restarted between phases, the inventory check, timing and the comparison of two runs.
//
//   node @boilerplate/tooling/test-stage-selftest-parallel.mjs <scratch-dir> [<case>...]
// The threads are fixture processes with the real runner, CLI hooks and eval (test-stage-selftest-fixture.mjs); no
// application is reachable. Driven by selftest-cli/selftest@worker/stage-selftest-parallel-offline.mjs.
import assert from "node:assert/strict";
import fs from "node:fs";
import { compare } from "./stage-selftest-evidence.mjs";
import { checkTiming, overlap, runCases, until } from "./test-stage-selftest-fixture.mjs";

const iso = (key, ms, more = {}) => ({ key, ms, isolated: true, ...more });
const shared = (key, ms, more = {}) => ({ key, ms, ...more });
const saved = (inst, name, text) => {
    const file = inst.root + "/" + name;
    fs.writeFileSync(file, text);
    return file;
};
const notRun = (result, thread) => result.entry(thread + "/(not-run)", thread)?.error ?? "";

const cases = {
    // AC 1, 2, 3, 4, 7, 9, 12: six threads, one of them without ordered phases, one SIMULATED older runner.
    async overlap(make) {
        // The long body is what the overlap saves: with a short one the clients' own start-up can cost more on a loaded machine.
        const thread = (n, long = 1000) => ({
            tests: [
                iso(n + "only/a", long),
                iso(n + "only/b", 100),
                iso(n + "mix/i1", 100),
                shared(n + "mix/s1", 30),
                iso(n + "mix/i2", 20),
                shared(n + "mix/s2", 30),
                iso(n + "mix/i3", 300),
            ],
        });
        const fixtures = Object.fromEntries(["worker", "t2", "t3", "t4", "t5"].map((n) => [n, thread(n, n === "t5" ? 1000 : 3000)]));
        // A several-line error whose first line is longer than a pipe takes at once, in an overlapped request.
        fixtures.t2.tests.push(iso("t2only/red", 50, { fail: "x".repeat(100000) + "\nsecond line" }));
        fixtures.t3.tests.push(shared("t3skip/s", 10, { skip: "fixture skip" }));
        // Isolated A exceeds its deadline and settles in its grace: B of the same module stays a skip, in both modes.
        Object.assign(fixtures.t5, { deadlineMs: 1700, graceMs: 2000 });
        fixtures.t5.tests.push(iso("late/a", 2000), shared("late/b", 10));
        Object.assign(fixtures, { t6: { ...thread("t6"), runner: "signal" }, t7: { ...thread("t7"), runner: "bare" } });
        const lone = (key, name) => /mix\/(s|i2)/.test(key) || key === "late/b" || name === "t6" || name === "t7";
        const runs = {};
        const measure = async (jobs, inst) => {
            const result = await inst.drive(["--all"], { jobs }).done;
            runs[jobs] = { ...result, ...overlap(inst.spans(), lone), file: saved(inst, "out" + jobs, result.out) };
            assert.equal(result.code, 1, "the red test makes the drive red\n" + result.out);
            assert.deepEqual(
                result.report
                    .filter((e) => e.error)
                    .map((e) => e.thread + " " + e.test)
                    .sort(),
                ["t2 t2only/red", "t5 late/a"],
            );
            assert.equal(result.entry("late/b").skipped, true);
            checkTiming(result.out, inst.spans(), (key) => /only\/|mix\/i1|late\/a/.test(key), jobs);
            assert.deepEqual(runs[jobs].mixed, [], "a test that is not independent, or of an older thread, ran beside another thread");
        };
        // At the same time, so that both meet the same load: one after the other, a load on the second run alone decides.
        const [single, inst] = [await make(fixtures, "jobs1"), await make(fixtures, "jobs4")];
        await Promise.all([measure(1, single), measure(4, inst)]);
        assert.deepEqual([runs[1].most, runs[4].most], [1, 4], "threads side by side with 1 and 4 jobs");
        assert.ok(runs[4].ms < runs[1].ms, "4 jobs " + runs[4].ms + " ms, 1 job " + runs[1].ms + " ms");
        // Module order inside each thread is the registration order in both modes.
        for (const { spans } of [single, inst]) {
            const order = spans().filter((s) => s.what === "start" && s.key.startsWith("workermix/"));
            assert.equal(order.map((s) => s.key.slice(-2)).join(), "i1,s1,i2,s2,i3");
        }
        assert.ok(runs[4].entry("t2only/red").ms >= 45, "a several-line error keeps its time");
        const broken = runs[4].out.split("\n").filter((l) => l.includes("xxx") && !/^((t2: )?FAIL t2only\/red — x{100000} \(\d+ms\)| {4}Error: x{100000}|\[\{.*)$/.test(l));
        assert.equal(broken.length, 0, "lines of threads that run side by side mix");
        for (const part of [
            /^timing: setup/m,
            /^timing: phase lead .*at most 4 side by side/m,
            /^timing: phase middle .*at most 1 /m,
            /^timing: phase tail/m,
            /provisioning, readiness and the browser check are not/,
        ])
            assert.match(runs[4].out, part);
        assert.equal(compare(runs[1].file, runs[4].file).code, 0, compare(runs[1].file, runs[4].file).lines.join("\n"));
        assert.match(inst.log("worker"), /selftest --phase=lead --run-id=\S+ --progress=/);
        assert.doesNotMatch(inst.log("t6") + inst.log("t7"), /--cancel|--phase/);
        return "FIXTURE wall time: 1 job " + runs[1].ms + " ms, 4 jobs " + runs[4].ms + " ms";
    },

    // AC 2: the bound is the operator's number.
    async bound(make) {
        const inst = await make(Object.fromEntries(["worker", "t2", "t3"].map((n) => [n, { tests: [iso(n + "/a", 1000)] }])));
        assert.equal((await inst.drive(["--all"], { jobs: 2 }).done).code, 0);
        assert.equal(overlap(inst.spans()).most, 2);
    },

    // AC 14: an idle instance of older threads only is as green as before. AC 4: lanes 1 is asked as a whole.
    async plain(make) {
        const inst = await make({ worker: { runner: "bare", tests: [shared("m/a", 20)] }, t2: { lanes: 1, tests: [iso("m/b", 20)] } });
        const result = await inst.drive(["--all"]).done;
        assert.equal(result.code, 0, result.out);
        assert.deepEqual(result.report.map((e) => e.test).sort(), ["m/a", "m/b"]);
        assert.doesNotMatch(inst.log("t2"), /--phase/);
    },

    // AC 3, 11, 12 and the (not-run) entry: a lead body that never settles.
    async stopAfterLead(make) {
        const tests = [iso("lead/one", 20), iso("hang/body", 0, { hang: true }), shared("rest/a", 10), shared("rest/b", 10)];
        const inst = await make({ worker: { deadlineMs: 400, tests }, t2: { tests: [iso("t2/i", 800), shared("t2/s", 10), iso("t2/tail", 10)] } });
        const result = await inst.drive(["--all"]).done;
        assert.equal(result.code, 1);
        assert.match(result.entry("worker/(not-idle)", "worker").error, /hang\/body \(\d+ s past its deadline\)/);
        assert.equal(result.entry("t2/i").error, undefined, "the active request of another thread finishes");
        assert.ok(!inst.started("rest/a") && !inst.started("t2/s") && !inst.started("t2/tail"), "new work started beside the body");
        assert.match(notRun(result, "worker"), /^2 of 4 tests did not run: stopped by worker: .*hang\/body.*: rest\/a rest\/b$/);
        assert.match(notRun(result, "t2"), /^2 of 3 tests did not run: stopped by worker: .*: t2\/s t2\/tail$/);
        assert.equal(result.report.filter((e) => e.test.endsWith("(not-run)")).length, 2, "one entry per thread");
        const stopped = saved(inst, "stopped", result.out);

        // The rerun devpanel makes of the recorded failures, after a restart that cured the body.
        const keys = inst
            .failedState("full-suite-failed.tsv")
            .trim()
            .split("\n")
            .map((l) => l.split("\t")[1]);
        assert.ok(keys.includes("worker/(not-run)") && keys.includes("t2/(not-run)"));
        const restart = async (more = {}) => {
            await inst.kill("worker");
            await inst.start("worker", { tests: [{ ...tests[0], ...more }, iso("hang/body", 10), ...tests.slice(2)] });
        };
        await restart();
        const rerun = await inst.drive(["--tests", ...keys]).done;
        assert.equal(rerun.entry("hang/body").error, undefined, "the named test itself is cured");
        assert.equal(rerun.code, 1, "the rerun is green although tests never ran\n" + rerun.out);
        assert.ok(rerun.entry("worker/(not-run)").error && rerun.entry("t2/(not-run)").error);

        const whole = await inst.drive(["--all"]).done;
        assert.equal(whole.code, 0, whole.out);
        const complete = saved(inst, "complete", whole.out);
        // The body's own verdict changed (fail, then pass), so compare a stopped run without that difference too.
        assert.equal(compare(stopped, complete).code, 1);
        const same = saved(
            inst,
            "same",
            whole.out.replace(/^\[\{/m, '[{"test":"worker/(not-idle)","error":"stopped","thread":"worker"},{').replace(/\{"test":"rest\/a"[^}]*\},?/, ""),
        );
        for (const pair of [
            [same, complete],
            [complete, same],
            [same, same],
        ]) {
            const { code, lines } = compare(...pair);
            assert.equal(code, 3, lines.join("\n"));
            assert.match(lines.at(-1), /^INCOMPLETE, not equal/);
        }
        await restart({ fail: "changed" });
        const changed = saved(inst, "changed", (await inst.drive(["--all"]).done).out);
        const both = compare(same, changed);
        assert.equal(both.code, 1, "a changed verdict wins over an incomplete run");
        assert.ok(both.lines.includes("different: worker lead/one: pass / fail") && both.lines.some((l) => l.startsWith("first run incomplete: worker")));
        const report = (entries) => saved(inst, "r" + entries.length + entries[0]?.test.length, "== x/selftest.report\n" + JSON.stringify(entries) + "\n");
        const [p, q] = [
            { test: "m/a", thread: "w", ms: 1 },
            { test: "m/bb", thread: "w", ms: 1 },
        ];
        assert.equal(compare(report([p, q]), report([p])).code, 1, "missing");
        assert.equal(compare(report([p]), report([p, p, p])).code, 1, "duplicate");
        assert.equal(compare(report([p]), report([{ ...p, test: "m/a-c", skipped: true }, p, p, p])).code, 1, "extra");
        assert.equal(compare(report([p]), saved(inst, "cut", "worker: PASS m/a\n")).code, 3, "an output without a report");
    },

    // AC 3: the same rule after a middle request, and with JOBS=1.
    async stopAfterMiddle(make) {
        const fixtures = { t1: { deadlineMs: 300, tests: [shared("hang/body", 0, { hang: true })] }, worker: { tests: [shared("w/a", 10), iso("w/tail", 10)] } };
        for (const jobs of [4, 1]) {
            const inst = await make(fixtures, jobs);
            const result = await inst.drive(["--all"], { jobs }).done;
            assert.equal(result.code, 1);
            assert.match(result.entry("t1/(not-idle)").error, /hang\/body/);
            assert.ok(!inst.started("w/a") && !inst.started("w/tail"), "a later request started");
            assert.match(notRun(result, "worker"), /^2 of 2 tests did not run: .*: w\/a w\/tail$/);
        }
    },

    // AC 3, 14: a body left by an earlier caller. One that settles lets the run complete; one that does not: nothing starts.
    async bodyBefore(make) {
        for (const [name, code] of [
            ["settles", 0],
            ["stays", 1],
        ]) {
            const tests = [shared("old/body", 0, { hold: true }), shared("m/a", 10)];
            const inst = await make({ worker: { deadlineMs: 300, graceMs: 100, tests }, t2: { tests: [iso("t2/i", 10)] } }, name);
            await inst.cli("worker", "selftest", "=old/body");
            inst.forget();
            const drive = inst.drive(["--all"], { times: "0.3 " + (code ? 3 : 60) + " 0.4 0.4" });
            await until("the retry", () => drive.ended || /worker: runner busy \(old\/body/.test(drive.out));
            if (code === 0) inst.release("worker", "old/body");
            const result = await drive.done;
            assert.equal(result.code, code, result.out);
            assert.match(result.out, /worker: runner busy \(old\/body/);
            if (code === 0) continue;
            assert.ok(!inst.started("m/a") && !inst.started("t2/i"), "something started beside the body");
            assert.match(result.entry("worker/(not-idle)").error, /before the first request: old\/body/);
            assert.ok(notRun(result, "worker") && notRun(result, "t2"));
        }
    },

    // auditor-2.S2: another caller takes a later thread's runner when the one shared deadline is partly, or fully, used up.
    async busyLate(make) {
        for (const [name, total] of [
            ["partly", 12],
            ["fully", 1],
        ]) {
            const inst = await make({ worker: { tests: [shared("w/a", 1000, { hold: true })] }, x2: { tests: [shared("x2/long", 30000), shared("x2/b", 10)] } }, name);
            const drive = inst.drive(["--all"], { times: "0.3 " + total + " 0.4 0.4" });
            await until("the worker's request", () => inst.started("w/a"));
            const other = inst.cli("x2", "selftest", "=x2/long");
            await until("the other caller", () => inst.started("x2/long"));
            inst.release("worker", "w/a");
            const result = await drive.done;
            assert.equal(result.code, 1);
            assert.ok(result.entry("(suite-busy)", "x2").error, result.out);
            assert.match(result.entry("x2/(not-idle)").error, /x2\/long/);
            assert.match(notRun(result, "x2"), /^2 of 2 tests did not run/);
            assert.ok(result.ms < 25000, "the drive went on past the deadline: " + result.ms + " ms");
            const asked = inst.log("x2").match(/^selftest --progress|^selftest --phase=middle/gm).length;
            assert.ok(name === "partly" ? asked > 1 : asked === 1, asked + " requests with the deadline " + name + " used");
            await inst.kill("x2");
            await other;
        }
    },

    // AC 11: a service thread or the worker lost, or a thread restarted, after its lead request.
    async lostThreads(make) {
        for (const [name, restart] of Object.entries({ b: false, b2: true, worker: false })) {
            const fixture = { tests: [iso("b/lead", 10), shared("b/rest", 10)] };
            const inst = await make({ a1: { tests: [shared("a1/long", 0, { hold: true })] }, worker: { tests: [] }, z: { tests: [shared("z/a", 10)] }, [name]: fixture }, name);
            const drive = inst.drive(["--all"]);
            await until("the middle phase", () => inst.started("a1/long"));
            await inst.kill(name);
            if (restart) await inst.start(name, fixture);
            inst.release("a1", "a1/long");
            const result = await drive.done;
            assert.equal(result.code, 1);
            assert.match(result.entry(restart ? "(phase-run)" : name + "/(incomplete)", name).error, restart ? /no lead phase on this thread/ : /not reachable now/);
            assert.match(notRun(result, name), /^1 of 2 tests did not run: .*: b\/rest$/);
            assert.equal(result.entry("z/a").error, undefined, "the other threads are still asked");
        }
    },
};

await runCases(cases, "stage-selftest-parallel checks passed");
