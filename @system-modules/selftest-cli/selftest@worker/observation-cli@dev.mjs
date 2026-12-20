// @DOC The real selftest command of another thread with and without --observe=FILE: off by default, one whole stream when it is asked for, an RPC to a third thread as a gap, and refused files (AC1, AC2, AC9).
/* global ß */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { frequencies, inScratch, observedOutside } from "../harness/observed-run.mjs";

export const serial = "it runs the selftest command of another thread, whose own tests must not run meanwhile";

const KEY = "selftest-cli/log-attribution-rpc";
const BUSY_MS = 60000;

// The command as an operator gives it. It never rejects: a refusal is an answer of this test.
const command = (thread, args) =>
    new Promise((resolve) => {
        const options = { cwd: ß.CWD, timeout: 120000, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, STARTER: ß.STARTER } };
        execFile("bash", ["@boilerplate/tooling/cli.sh", "@" + thread, "selftest", ...args], options, (error, stdout, stderr) =>
            resolve({ ok: error === null, out: stdout + stderr }),
        );
    });

// A thread that runs a suite answers (suite-busy): its own run ends by itself.
async function whenIdle(thread, args) {
    const until = Date.now() + BUSY_MS;
    for (;;) {
        const answer = await command(thread, args);
        if (!answer.out.includes("(suite-busy)") || Date.now() > until) return answer;
        await new Promise((resolve) => setTimeout(resolve, 1000));
    }
}

export default async function observationCli() {
    const outside = observedOutside();
    if (outside !== null) return outside;
    // The observed test calls a handler of its module on another thread, so two threads besides this one must be there, or this one answers too.
    const probe = this.rpc.attributionProbe;
    const service = (name) => !["task", "manual"].includes(ß.thread(name)?.lifecycle) && ß.thread.status(name) === "ready" && typeof probe[name] === "function";
    const servers = ß.thread.list().filter((name) => service(name));
    const thread = servers.find((name) => name !== ß.THREAD);
    if (thread === undefined || servers.length < 2) return ß.selftest.skip("this deployment has fewer than two ready server threads");
    const { readObservations } = await import(pathToFileURL(path.join(ß.CWD, "@boilerplate/tooling/selftest-observation.mjs")).href);

    return await inScratch(async (scratch) => {
        const file = path.join(scratch, "observation.jsonl");
        writeFileSync(file, "");
        const passed = "PASS " + KEY;

        // Without the option nothing is observed and nothing is written.
        const plain = await whenIdle(thread, ["=" + KEY]);
        assert.ok(plain.ok && plain.out.includes(passed), plain.out);
        assert.equal(readFileSync(file, "utf8"), "");

        // With it, the module's tests of that thread; another one that fails is not the subject here.
        const observed = await whenIdle(thread, ["selftest-cli/", "--skip-heavy", "--observe=" + file]);
        assert.ok(observed.out.includes(passed), observed.out);
        const text = readFileSync(file, "utf8");
        const stream = readObservations(text);
        assert.equal(stream.final, true, stream.reason);
        assert.deepEqual([stream.run.application, stream.run.thread], [ß.STARTER, thread]);
        const record = stream.records.find(({ key }) => key === KEY);
        const rpc = record.edges.find(({ kind }) => kind === "rpc");
        assert.match(rpc.target, /\/selftest-cli\/rpc\/attributionProbe@servers\.mjs$/);
        assert.ok(typeof rpc.thread === "string" && rpc.thread !== thread, "the edge names the thread that answered");
        assert.ok(
            record.gaps.some(({ code }) => code === "cross-thread"),
            "what the other thread did is a gap",
        );
        assert.notEqual(record.status, "complete");
        assert.ok(!text.includes("diverted") && !text.includes("-control-"), "the stream holds an argument of the call");

        // A file that has a stream, one that is not there, one outside runtime/, a relative path, and the file of the progress.
        const empty = path.join(scratch, "empty.jsonl");
        writeFileSync(empty, "");
        for (const [target, reason, ...more] of [
            [file, /must be empty/],
            [path.join(scratch, "absent.jsonl"), /must exist/],
            [path.join(ß.CWD, ß.STARTER + ".mjs"), /must be under this instance's runtime/],
            [path.relative(ß.CWD, empty), /needs an absolute path/],
            [empty, /two different files/, "--progress=" + empty],
        ]) {
            const refused = await command(thread, ["=" + KEY, "--observe=" + target, ...more]);
            assert.ok(!refused.ok && reason.test(refused.out), refused.out);
        }
        assert.deepEqual([readFileSync(file, "utf8"), readFileSync(empty, "utf8")], [text, ""], "a refused command wrote nothing");
        return ß.selftest.note(
            "@" +
                thread +
                " selftest selftest-cli/ --observe: " +
                stream.records.length +
                " records, " +
                text.length +
                " B; " +
                frequencies(stream.records) +
                "; rpc to " +
                rpc.thread +
                " is cross-thread",
        );
    });
}
