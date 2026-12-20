#!/usr/bin/env node
// @DOC Offline regression of the selftest commands over an unknown test population: an unreadable thread declaration ends as a named diagnostic, never as a successful plan or dispatch; --inspect writes nothing, every JSON answer is complete through a pipe, and a change of any file the runner registers is in the diff and the plan.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { diffSnapshots, snapshotTree } from "./selftest-diff.mjs";

const PROJECT = path.resolve(path.dirname(fs.realpathSync(fileURLToPath(import.meta.url))), "../..");

function writeFiles(root, map) {
    for (const [rel, content] of Object.entries(map)) {
        const full = path.join(root, rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, content);
    }
}

// The baseline form: a source snapshot with the content of its modules.
const snapshotOf = (root) =>
    spawnSync(process.execPath, ["@boilerplate/tooling/selftest-exec.mjs", "--inspect", "snapshot", "--candidate", root], { cwd: PROJECT, encoding: "utf8" }).stdout;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selftest-unknown-"));
try {
    // --- The commands: a valid registry without a change is empty and exits 0. An unreadable thread declaration is a
    // named diagnostic and exits 4, for the plan and the dispatch, also under --full and beside another valid service. ---
    const calls = path.join(tmp, "calls.log");
    const body = 'export default async function () { throw new Error("MUST NOT RUN"); }\n';
    const threads = (definition) => "export default function () {\n    return { " + definition + " };\n}\n";
    for (const services of [["worker"], ["worker", "zeta"]]) {
        const root = path.join(tmp, "services-" + services.length);
        writeFiles(root, {
            "@boilerplate/node-version": "22\n",
            "deployment-scope.json": JSON.stringify({ applicationFiles: ["AppOne.mjs"] }),
            "app-modules/base/threads.mjs": threads('worker: { lifecycle: "service", roles: {} }'),
            "app-modules/base/selftest@worker/basic.mjs": body,
            "app-modules/back/selftest@servers/serves.mjs": body,
            ...(services.includes("zeta") ? { "app-modules/back/threads.mjs": threads('zeta: { lifecycle: "service", roles: { servers: {} } }') } : {}),
        });
        for (const thread of services) {
            writeFiles(root, { ["runtime/processes/cli/AppOne." + thread]: '#!/bin/bash\necho "$*" >> "' + calls + '"\n' });
            fs.chmodSync(path.join(root, "runtime/processes/cli/AppOne." + thread), 0o755);
        }
        const baseline = path.join(tmp, "baseline.json");
        const run = (...args) => {
            const command = ["@boilerplate/tooling/tests.sh", ...args, "--candidate", root, "--baseline", baseline, "--starter", "AppOne"];
            const res = spawnSync("bash", command, { cwd: PROJECT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
            return { status: res.status, out: res.stdout, err: res.stderr, json: res.stdout.startsWith("{") ? JSON.parse(res.stdout) : null };
        };
        fs.writeFileSync(baseline, JSON.stringify(run("--inspect", "snapshot").json));
        // The preview of a tree whose services do not run ends with their absence (5) and still holds the plan. The dispatch of an empty plan is in test-selftest-affected-run.mjs.
        for (const thread of services) fs.renameSync(path.join(root, "runtime/processes/cli/AppOne." + thread), path.join(root, "runtime/" + thread));
        const empty = run("--affected", "--plan", "--json");
        assert.deepEqual([empty.status, empty.json.plan.status, empty.json.plan.selected], [5, "empty", []], empty.err + JSON.stringify(empty.json.plan.fallbacks));
        for (const thread of services) fs.renameSync(path.join(root, "runtime/" + thread), path.join(root, "runtime/processes/cli/AppOne." + thread));

        writeFiles(root, { "app-modules/base/threads.mjs": "export default { syntax error;" });
        for (const mode of ["--affected", "--full"]) {
            const plan = run(mode, "--plan", "--json");
            assert.deepEqual([plan.status, plan.json.outcome, plan.json.plan.status], [4, "incomplete", "incomplete"]);
            assert.match(plan.json.plan.incompleteReasons.join("\n"), /unreadable threads\.mjs in app-modules\/base/);
        }
        const dispatched = run("--affected");
        assert.equal(dispatched.status, 4);
        assert.match(dispatched.out, /incomplete .*app-modules\/base/);
        assert.equal(fs.existsSync(calls), false, "neither the empty nor the incomplete plan may reach a thread");

        // --inspect prints each stage and writes nothing; a saved snapshot is a baseline. Once, beside the valid service.
        if (services.length === 1) continue;
        fs.rmSync(path.join(root, "runtime/selftest-affected"), { recursive: true, force: true });
        const inventory = run("--inspect", "inventory");
        assert.deepEqual([inventory.status, inventory.json.complete, Object.keys(inventory.json.threads)], [1, false, services.slice(1)]);
        assert.match(inventory.json.incomplete.join("\n"), /unreadable threads\.mjs in app-modules\/base/);
        const diff = run("--inspect", "diff");
        assert.deepEqual([diff.status, diff.json.changes.map((c) => [c.kind, c.path])], [0, [["modified", "app-modules/base/threads.mjs"]]]);
        // A module that does not parse does not show what it reaches, so its tree is no complete baseline.
        const unread = run("--inspect", "snapshot");
        assert.deepEqual([unread.status, unread.json.content, unread.json.warnings.length], [1, null, 1]);
        writeFiles(root, { "app-modules/base/threads.mjs": threads('worker: { lifecycle: "service", roles: {} }') });
        const saved = run("--inspect", "snapshot");
        assert.equal(diffSnapshots({ baseline: saved.json, candidate: snapshotTree({ root }) }).conservativeScope, "none");
        assert.deepEqual(fs.readdirSync(path.join(root, "runtime")), ["processes"]);
        assert.equal(run("--inspect", "nothing").status, 2);
    }

    // --- A large answer reaches a pipe completely, with its exit code: the reader is execFile, as in
    // selftest-cli/static-inventory-agreement. The long reason makes the inventory and the plan larger than a pipe holds. ---
    const problems = [];
    const large = path.join(tmp, "large");
    const reason = "x".repeat(2 * 1024 * 1024);
    writeFiles(large, {
        "app-modules/base/threads.mjs": threads('worker: { lifecycle: "service", roles: {} }'),
        "app-modules/base/selftest@worker/basic.mjs": 'export const heavy = "' + reason + '";\n' + body,
        "@boilerplate/node-version": "22\n",
    });
    for (let i = 0; i < 1000; i++) writeFiles(large, { ["app-modules/base/include/" + "y".repeat(200) + i + ".json"]: "" });
    const emptyBaseline = path.join(tmp, "empty.json");
    fs.writeFileSync(emptyBaseline, JSON.stringify({ ...snapshotTree({ root: large, application: "AppOne" }), files: {} }));
    const common = ["--candidate", large, "--baseline", emptyBaseline, "--starter", "AppOne"];
    for (const [args, expected] of [
        [["--inspect", "inventory"], 0],
        [["--inspect", "snapshot"], 0],
        [["--inspect", "diff"], 0],
        [["--full", "--plan", "--json", "--skip-heavy"], 5],
        [["--full", "--plan", "--skip-heavy"], 5],
        [["--affected", "--json", "--skip-heavy"], 5],
        [["--full", "--plan", "--json", "--skip-heavy", "base/basic"], 5],
    ]) {
        const command = ["@boilerplate/tooling/selftest-exec.mjs", ...args, ...common];
        const { status, stdout } = await new Promise((resolve) =>
            execFile(process.execPath, command, { cwd: PROJECT, maxBuffer: 256 * 1024 * 1024 }, (error, stdout) => resolve({ status: error ? error.code : 0, stdout })),
        );
        // A cut answer is no JSON; the text form of the plan ends with the long reason.
        let whole = stdout.endsWith(reason + "\n");
        try {
            if (args.includes("--json") || args.includes("--inspect")) whole = JSON.parse(stdout) !== null;
        } catch {
            whole = false;
        }
        if (!whole || stdout.length < 256 * 1024) problems.push(args.join(" ") + ": " + stdout.length + " characters reached the pipe");
        if (status !== expected) problems.push(args.join(" ") + ": exit " + status + ", expected " + expected);
    }

    // --- Every file the runner registers is in the diff and the plan, also in a module whose name is ignored elsewhere. ---
    // Imported here: the code before the repair has no such file, and the first part of this test must fail there for its own reason.
    const { IGNORED_ANY, IGNORED_TOP } = await import("./selftest-paths.mjs");
    const named = path.join(tmp, "named");
    const registered = [".dotted", ...IGNORED_TOP, ...IGNORED_ANY].map((module) => "app-modules/" + module + "/selftest/check.mjs");
    const expected = [...new Set([...registered, "app-modules/base/selftest/.hidden.mjs"])].sort();
    writeFiles(named, { "@boilerplate/node-version": "22\n", "app-modules/base/threads.mjs": threads('worker: { lifecycle: "service", roles: {} }') });
    // Ignored on both sides, so a change of them is none: generated content inside a module and a dot file that is no code.
    const ignored = ["app-modules/base/.gitignore", "app-modules/base/include/.cache/x.mjs", "app-modules/base/dist/x.mjs", "runtime/x.mjs", "dist/x.mjs"];
    for (const file of [...expected, ...ignored]) writeFiles(named, { [file]: body });
    const saved = path.join(tmp, "named.json");
    const ask = (...args) =>
        JSON.parse(
            spawnSync(process.execPath, ["@boilerplate/tooling/selftest-exec.mjs", ...args, "--candidate", named, "--baseline", saved], { cwd: PROJECT, encoding: "utf8" }).stdout,
        );
    fs.writeFileSync(saved, JSON.stringify(ask("--inspect", "snapshot")));
    for (const file of [...expected, ...ignored]) writeFiles(named, { [file]: body + "// changed\n" });
    const inventory = ask("--inspect", "inventory");
    const { changes } = ask("--inspect", "diff");
    const { status, selected } = ask("--affected", "--plan", "--json").plan;
    const answers = {
        inventory: Object.values(inventory.threads.worker.tests).map((t) => t.source),
        diff: changes.map((c) => c.path),
        plan: selected.map((s) => s.source),
    };
    for (const [name, sources] of Object.entries(answers)) {
        const missing = expected.filter((file) => !sources.includes(file));
        if (missing.length > 0 || sources.length !== expected.length)
            problems.push("the " + name + " holds " + sources.length + " of " + expected.length + " changed tests, without " + missing.join(", "));
    }
    if (status !== "selected") problems.push("the plan is " + status);
    // --- A file that no thread loads in this mode does not touch an unchanged plan. A read one that fails is a named entry of
    // a complete answer, with the exit code of an incomplete inventory (1) or plan (4). ---
    for (const [module, code, status] of [
        ["extra@prod", 0, "empty"],
        ["extra", 1, "incomplete"],
    ]) {
        const root = path.join(tmp, "import-" + module);
        const source = "app-modules/" + module + "/selftest/percent.mjs";
        writeFiles(root, {
            "@boilerplate/node-version": "22\n",
            "app-modules/base/threads.mjs": threads('worker: { lifecycle: "service", roles: {} }'),
            "app-modules/base/selftest/check.mjs": body,
        });
        writeFiles(root, { [source]: 'import "../100%.mjs";\n' + body, ["app-modules/" + module + "/100%.mjs"]: "" });
        const own = path.join(tmp, "import.json");
        fs.writeFileSync(own, snapshotOf(root));
        for (const args of [
            ["--inspect", "inventory"],
            ["--affected", "--plan", "--json"],
        ]) {
            const command = ["@boilerplate/tooling/selftest-exec.mjs", ...args, "--candidate", root, "--baseline", own];
            const res = spawnSync(process.execPath, command, { cwd: PROJECT, encoding: "utf8", env: { ...process.env, NODE_ENV: "development" } });
            // Every field is read from the answer itself: an empty, cut or other answer throws here and is a problem.
            try {
                const isInventory = args.includes("--inspect");
                const answer = isInventory ? JSON.parse(res.stdout) : JSON.parse(res.stdout).plan;
                const lines = isInventory ? answer.incomplete : answer.incompleteReasons;
                assert.deepEqual([res.status, isInventory ? answer.complete : answer.status], [isInventory ? code : code === 1 ? 4 : 5, isInventory ? code === 0 : status]);
                assert.equal(lines.length, code);
                if (code === 1) assert.ok(lines[0].includes(source), lines[0]);
            } catch (e) {
                problems.push(module + ", " + args.join(" ") + ": exit " + res.status + ", " + res.stdout.length + " characters, " + res.stderr.trim() + " " + e.message);
            }
        }
    }
    // --- A thread whose computed name is no string in this mode: its changed test never ends as an empty plan with exit 0. ---
    const unnamed = path.join(tmp, "unnamed");
    const changed = "app-modules/base/selftest@servers/check.mjs";
    writeFiles(unnamed, {
        "@boilerplate/node-version": "22\n",
        "app-modules/base/threads.mjs": threads("worker: { roles: {} }"),
        "app-modules/second/threads.mjs": threads('[process.env.NODE_ENV === "production" ? "web" : undefined]: { roles: { servers: {} } }'),
        [changed]: body,
    });
    const unnamedBaseline = path.join(tmp, "unnamed.json");
    fs.writeFileSync(unnamedBaseline, snapshotOf(unnamed));
    writeFiles(unnamed, { [changed]: body + "// changed\n" });
    for (const [mode, expectedAnswer] of [
        ["development", [4, "incomplete", 0]],
        ["production", [5, "selected", 1]],
    ]) {
        const command = ["@boilerplate/tooling/selftest-exec.mjs", "--affected", "--plan", "--json", "--candidate", unnamed, "--baseline", unnamedBaseline];
        const res = spawnSync(process.execPath, command, { cwd: PROJECT, encoding: "utf8", env: { ...process.env, NODE_ENV: mode } });
        try {
            const { plan } = JSON.parse(res.stdout);
            assert.deepEqual([res.status, plan.status, plan.summary.selected], expectedAnswer);
            if (mode === "development") assert.ok(plan.incompleteReasons[0].includes("threads.mjs in app-modules/second"), plan.incompleteReasons[0]);
            else assert.deepEqual(plan.byThread, { web: ["base/check"] });
        } catch (e) {
            problems.push("computed thread name in " + mode + ": " + e.message);
        }
    }
    if (problems.length > 0) throw new Error(problems.length + " departure(s):\n" + problems.join("\n"));

    process.stdout.write("test-selftest-unknown-population OK\n");
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}
