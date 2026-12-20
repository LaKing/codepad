// @DOC Shared parts of the test-selftest-affected-*.mjs regressions: the checks of a plan without services, and cases that run side by side, each on an application of its own with booted fake threads, a baseline and an earlier release proof.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createApp } from "./test-selftest-affected-fixture.mjs";

export const PROOF = "runtime/log/current/threads/Dev.builder/current/tested-release.sha256";
export const RECEIPT = "runtime/releases/current-receipt.json";

export async function until(what, test) {
    for (const end = Date.now() + 30000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 20))) if (test()) return;
    throw new Error("timed out waiting for " + what);
}
// An application with booted threads, an unchanged baseline and an earlier release proof.
async function fixture(app) {
    const sha = (file) => createHash("sha256").update(app.read(file)).digest("hex");
    app.write(RECEIPT, "{}");
    app.write("runtime/log/current/threads/Dev.builder/current/frontend.json", "{}");
    const evidence = sha(RECEIPT) + " " + sha("runtime/log/current/threads/Dev.builder/current/frontend.json") + "\n";
    const prove = () => app.write(PROOF, evidence);
    prove();
    await app.boot();
    await app.baseline();
    // True for the unchanged proof, false for none. Nothing but the bytes of the full run may ever stand there.
    const proof = () => {
        const text = app.read(PROOF);
        assert.ok([null, evidence].includes(text), "the content of the proof changed");
        return text !== null;
    };
    return {
        app,
        proof,
        prove,
        run: (...args) => app.run("--affected", "--json", ...args),
        // What must hold after each failure: the exit status, and no release proof.
        fails(what, answer, status, outcome) {
            assert.deepEqual([answer.status, answer.json.exitCode, answer.json.outcome], [status, status, outcome], what + " " + answer.out.slice(-1500) + answer.err);
            assert.equal(proof(), false, what + ": the earlier proof");
        },
        // Each file of runtime/ with its content, without what the fake threads write.
        files: () =>
            fs
                .readdirSync(path.join(app.root, "runtime"), { recursive: true, withFileTypes: true })
                .filter((e) => e.isFile() && !e.parentPath.endsWith("/fixture"))
                .map((e) => [path.join(e.parentPath, e.name), fs.readFileSync(path.join(e.parentPath, e.name), "utf8")])
                .sort(),
    };
}

// For the plans of an application without services.
export const MODULES = "app-modules/";
export const GUIDE = "@boilerplate/documentation/selftest-observation.md";
export const GUARDS = ["documentation/skill-linker", "guards/tree"];

// Adds the two other tests that read documentation, makes the baseline and gives what a check of a plan needs.
export async function planner(app) {
    app.write("@system-modules/documentation/selftest@worker/skill-linker.mjs", 'export const treeWide = "reads the skills";\nexport default async function () {}\n');
    app.write("@system-modules/selftest-cli/selftest@worker/incremental-selftests-offline.mjs", "export default async function () {}\n");
    await app.baseline();
    const keys = (answer) => [...new Set(answer.json.plan.selected.map((s) => s.key))].sort();
    const decision = (answer, name) => answer.json.plan.modules[MODULES + name].decision;
    // Plans with changed files and puts them back. `expected` are the selected keys beside the tree-wide guards.
    const changed = async (what, files, expected, ...args) => {
        for (const [file, text] of Object.entries(files)) app.write(file, text);
        const answer = await app.plan(...args);
        for (const file of Object.keys(files)) app.original(file) === undefined ? app.remove(file) : app.write(file, app.original(file));
        assert.equal(answer.json.schema, "selftest-affected/v1");
        if (expected) assert.deepEqual(keys(answer), [...expected, ...GUARDS].sort(), what);
        return answer;
    };
    const edit = (file) => ({ [file]: app.original(file) + "\n" });
    return { keys, decision, changed, edit };
}

// Runs the cases named on the command line, or all. Each one mostly waits for its own child processes.
export async function runCases(cases, passed) {
    const only = process.argv.slice(2);
    const unknown = only.filter((name) => !Object.hasOwn(cases, name));
    if (unknown.length) {
        console.error("no such case: " + unknown.join(" ") + "\ncases: " + Object.keys(cases).join(" "));
        process.exit(2);
    }
    const results = await Promise.allSettled(
        Object.entries(cases)
            .filter(([name]) => !only.length || only.includes(name))
            .map(async ([name, check]) => {
                const app = createApp(name);
                try {
                    await check(await fixture(app));
                } catch (cause) {
                    throw new Error("case " + name, { cause });
                } finally {
                    await app.close();
                }
            }),
    );
    for (const { reason } of results.filter((r) => r.status === "rejected")) console.error(reason);
    if (results.some((r) => r.status === "rejected")) process.exitCode = 1;
    else process.stdout.write(passed + "\n");
}
