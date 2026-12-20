// @DOC Offline regression of a stage drive that gets a signal (stage-module-selftest.sh): every request is cancelled, the drive waits for the bodies' cleanup, also for bodies of earlier requests, and nothing stays on the threads or the disk.
//
//   node @boilerplate/tooling/test-stage-selftest-cancel.mjs <scratch-dir> [<case>...]
// Fixture threads as in test-stage-selftest-parallel.mjs. Runner "bare" is a SIMULATED runner without `signal`: this is the
// only place where the driver's guard for such a runner was tried.
import assert from "node:assert/strict";
import { runCases, sleep, until } from "./test-stage-selftest-fixture.mjs";

const CODES = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };
const iso = (key, ms, more = {}) => ({ key, ms, isolated: true, ...more });
const shared = (key, ms, more = {}) => ({ key, ms, ...more });

// What must hold once a cancelled drive has ended.
async function clean(inst, result, signal, threads) {
    assert.equal(result.code, CODES[signal], result.out);
    assert.ok(result.report.some((e) => e.test === "(cancelled)" && !e.thread && e.error));
    assert.equal(inst.unfinished(), 0, "the drive ended while a body ran\n" + result.out);
    assert.ok(inst.spans().every((s) => s.at <= result.at));
    assert.deepEqual(inst.progressFiles(), []);
    for (const name of threads) assert.equal(await inst.leftovers(name), "clean", name);
    const before = inst.spans().length;
    await sleep(300);
    assert.equal(inst.spans().length, before, "a test started after the drive ended");
}

const cases = {
    // AC 10: each signal in each phase. The body that runs ends with its cleanup; the module's next test never starts.
    async phases(make) {
        const tests = (n) => [
            iso(n + "/lead", 0, { hold: true, cleanupMs: 300 }),
            iso(n + "/lead2", 10),
            shared(n + "/mid", 0, { hold: true, cleanupMs: 300 }),
            shared(n + "/mid2", 10),
            iso(n + "/tail", 0, { hold: true, cleanupMs: 300 }),
            iso(n + "/tail2", 10),
        ];
        const plan = [
            ["SIGINT", "lead", false],
            ["SIGTERM", "mid", false],
            ["SIGHUP", "tail", false],
            ["SIGINT", "tail", true],
            ["SIGTERM", "lead", true],
            ["SIGHUP", "mid", true],
            ["SIGHUP", "lead", false],
            ["SIGINT", "mid", false],
            ["SIGTERM", "tail", false],
        ];
        const each = async ([signal, phase, group]) => {
            const inst = await make({ worker: { tests: tests("w") }, t2: { tests: tests("t") } }, signal + phase);
            for (const earlier of { lead: [], mid: ["lead"], tail: ["lead", "mid"] }[phase]) for (const name of ["worker", "t2"]) inst.release(name, "m/" + earlier);
            const drive = inst.drive(["--all"]);
            await until(phase, () => inst.started("w/" + phase) || inst.started("t/" + phase));
            drive.signal(signal, group);
            await Promise.all(["worker", "t2"].map((name) => inst.releaseCancelled(drive, name, "m/" + phase)));
            const result = await drive.done;
            await clean(inst, result, signal, ["worker", "t2"]);
            for (const n of ["w", "t"]) assert.ok(!inst.started(n + "/" + phase + "2"), "a test started after " + signal);
            assert.match(result.entry("worker/(not-run)").error, /cancelled by a signal: .*w\/tail2/);
        };
        for (let i = 0; i < plan.length; i += 3) await Promise.all(plan.slice(i, i + 3).map(each));
    },

    // Runners without --cancel get the signal prepared over eval, and never a flag they do not know.
    async olderRunners(make) {
        for (const runner of ["signal", "bare"]) {
            for (const mode of [["--all"], ["col/m"]]) {
                const tests = [shared("m/a", 0, { hold: true, cleanupMs: 200 }), shared("m/b", 10), shared("m/c", 10)];
                const inst = await make({ worker: { runner, concurrency: 1, tests } }, runner + (mode[0] === "--all"));
                const drive = inst.drive(mode);
                await until("the body", () => inst.started("m/a"));
                drive.signal("SIGTERM");
                await inst.releaseCancelled(drive, "worker", "m/a");
                const result = await drive.done;
                await clean(inst, result, "SIGTERM", ["worker"]);
                assert.ok(!inst.started("m/b") && !inst.started("m/c"), "a test started after the cancellation");
                assert.doesNotMatch(inst.log("worker"), /--cancel/);
                // The bodies are the registered ones again: a later request runs them.
                assert.match(await inst.cli("worker", "selftest", "=m/b"), /PASS m\/b/);
            }
        }
    },

    // The token that names a prepared request reaches neither the runner, where it would change the scheduling, nor a file.
    async token(make) {
        const inst = await make({ worker: { runner: "signal", tests: [shared("m/a", 10), shared("m/red", 10, { fail: "red" })] } });
        const red = await inst.drive(["col/m"]).done;
        assert.equal(red.code, 1);
        const again = await inst.drive(["col/m"]).done;
        assert.deepEqual(inst.log("worker").match(/^run first=.*/gm), ["run first=[]", 'run first=["m/red"]']);
        assert.doesNotMatch(red.out + again.out + inst.failedState("selftest-failed.tsv"), /stage-[0-9a-f]{8}-/);
        assert.equal(await inst.leftovers("worker"), "clean");
    },

    // The selftest command loads test files before it takes the lease: an idle runner is then no proof that it ended.
    async duringLoad(make) {
        for (const runner of ["current", "signal"]) {
            for (const lost of [false, true]) {
                const inst = await make({ worker: { runner, loadHold: true, tests: [shared("m/a", 10)] } }, runner + lost);
                const drive = inst.drive(["--all"]);
                await until("the request", () => /^selftest .*--progress=/m.test(inst.log("worker")));
                if (lost) inst.killClient("worker");
                drive.signal("SIGTERM");
                await inst.releaseCancelled(drive, "worker", "m/load");
                const result = await drive.done;
                await clean(inst, result, "SIGTERM", ["worker"]);
                assert.ok(!inst.started("m/a"));
                assert.match(result.entry("worker/(not-run)").error, /: m\/a$/);
            }
        }
    },

    // A body past its deadline is still waited for; nothing but its end, or its process's, ends the wait.
    async overdue(make) {
        const settles = await make({ worker: { deadlineMs: 300, graceMs: 100, tests: [shared("m/late", 0, { hold: true, cleanupMs: 400 }), shared("m/b", 10)] } }, "settles");
        let drive = settles.drive(["--all"]);
        await until("the body", () => settles.started("m/late"));
        drive.signal("SIGINT");
        await until("the wait", () => drive.ended || /worker: waiting for m\/late \(\d+ s past its deadline\) to end/.test(drive.out));
        assert.equal(drive.ended, false, "the drive did not wait for the overdue body");
        settles.release("worker", "m/late");
        let result = await drive.done;
        await clean(settles, result, "SIGINT", ["worker"]);

        const hangs = await make({ worker: { deadlineMs: 300, graceMs: 100, tests: [shared("m/hang", 0, { hang: true })] } }, "hangs");
        drive = hangs.drive(["--all"]);
        await until("the body", () => hangs.started("m/hang"));
        drive.signal("SIGTERM");
        await sleep(2500);
        assert.equal(drive.ended, false, "the drive left a running body behind");
        await hangs.kill("worker");
        result = await drive.done;
        assert.equal(result.code, 143);
        assert.match(result.entry("worker/(cleanup-unproved)").error, /last seen running: m\/hang/);
    },

    // A thread that does not answer is alive: its event loop is blocked, and the drive waits for it.
    async blocked(make) {
        const inst = await make({ worker: { tests: [shared("m/block", 100, { block: true }), shared("m/b", 10)] } });
        const drive = inst.drive(["--all"]);
        await until("the body", () => inst.started("m/block"));
        inst.killClient("worker");
        drive.signal("SIGTERM");
        await until("the wait", () => drive.ended || /worker: does not answer, its event loop is blocked; waiting/.test(drive.out));
        assert.equal(drive.ended, false, "the drive did not wait for the blocked thread");
        inst.release("worker", "m/block");
        await clean(inst, await drive.done, "SIGTERM", ["worker"]);
    },

    // auditor-1-10: a1's body outlives its request, the drive goes on to the worker, and the signal arrives there.
    async earlierBody(make) {
        const each = async (args, runner) => {
            const a1 = { runner, deadlineMs: 300, graceMs: 100, tests: [iso("m/a", 0, { hold: true, cleanupMs: 300 })] };
            const inst = await make({ a1, worker: { runner, tests: [iso("m/b", 0, { hold: true })] } }, args[0] + runner);
            const drive = inst.drive(args);
            await until("the worker's request", () => inst.started("m/b") && /^a1: (lead phase )?done/m.test(drive.out));
            assert.equal(inst.unfinished(), 2, "the body of the first request still runs");
            drive.signal("SIGTERM");
            await inst.releaseCancelled(drive, "worker", "m/b");
            await until("the wait for a1", () => drive.ended || /a1: waiting for m\/a \(\d+ s past its deadline\) to end/.test(drive.out));
            assert.equal(drive.ended, false, "the drive left the body of its first request behind");
            inst.release("a1", "m/a");
            await clean(inst, await drive.done, "SIGTERM", ["a1", "worker"]);
        };
        const modes = [["--tests", "m/a", "m/b"], ["col/m"]];
        await Promise.all(modes.flatMap((args) => ["current", "signal"].map((runner) => each(args, runner))));
        // An older runner never has a request beside another one in --all, so a body it leaves ends the drive there.
        await each(["--all"], "current");
    },

    // The other side of earlierBody: a body another caller left is not this drive's to wait for.
    async foreignBody(make) {
        const inst = await make({ worker: { deadlineMs: 300, graceMs: 100, tests: [shared("m/old", 0, { hold: true }), shared("n/b", 0, { hold: true })] } });
        await inst.cli("worker", "selftest", "=m/old");
        const drive = inst.drive(["--tests", "n/b"]);
        await until("the body", () => inst.started("n/b"));
        drive.signal("SIGTERM");
        // Not releaseCancelled(): the short deadline is n/b's too, so its request can end before the cancellation arrives.
        await until("the signal", () => drive.out.includes("cancelled by a signal"));
        inst.release("worker", "n/b");
        assert.equal((await drive.done).code, 143);
        assert.equal(inst.unfinished(), 1, "the drive waited for another caller's test");
    },

    // A busy runner ends neither the retry nor the drive late: the signal does.
    async whileBusy(make) {
        const inst = await make({ worker: { tests: [shared("m/a", 0, { hold: true }), shared("m/b", 10)] } });
        const other = inst.cli("worker", "selftest", "=m/a");
        await until("the other caller", () => inst.started("m/a"));
        const drive = inst.drive(["col/m"], { times: "30 60 0.4 0.4" });
        await until("the retry", () => drive.out.includes("runner busy"));
        drive.signal("SIGTERM");
        const result = await drive.done;
        assert.equal(result.code, 143);
        assert.equal(inst.unfinished(), 1, "the drive waited for another caller's test");
        inst.release("worker", "m/a");
        assert.match(await other, /PASS m\/a/);
    },
};

await runCases(cases, "stage-selftest-cancel checks passed");
