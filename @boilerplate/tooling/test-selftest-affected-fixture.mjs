// @DOC The fixture application of the test-selftest-affected-*.mjs regressions: a small source tree, and fake thread CLIs that answer with the real selection, result lines and closing line of the framework.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const PROJECT = path.resolve(import.meta.dirname, "../..");
const BODY = "export default async function () {}\n";
const reach = (name) => "export default function () {\n    this.ingress(ß.module." + name + ");\n}\n";
const A = "app-modules/";
// invoice -> company -> view -> database, and the test of billing reaches database.
const TREE = {
    "deployment-scope.json": JSON.stringify({ applicationFiles: ["Dev.mjs"] }),
    "Dev.mjs": "export {};\n",
    version: "0.1.1\n",
    "@boilerplate/version": "0.1.1\n",
    "config/app.json": "{}",
    "@boilerplate/node-version": "22\n",
    "@boilerplate/core/kernel.mjs": "export {};\n",
    "@boilerplate/tooling/stage-node-env.sh": "export NODE_BIN='" + process.execPath + "'\n",
    [A + "base/threads.mjs"]:
        "export default function () {\n    return {\n        worker: { roles: {} },\n        web: { roles: { servers: {} } },\n        web2: { roles: { servers: {} } },\n" +
        '        job: { lifecycle: "task", roles: {} },\n        hand: { lifecycle: "manual", roles: {} },\n    };\n}\n',
    [A + "database/module.mjs"]: "export default function () {}\n",
    [A + "database/documents/seeds/rows.json"]: "{}",
    [A + "database/selftest@worker/rows.mjs"]: BODY,
    [A + "view/module.mjs"]: reach("database"),
    [A + "view/selftest@worker/list.mjs"]: BODY,
    [A + "view/selftest@worker/slow.mjs"]: 'export const heavy = "90 s";\n' + BODY,
    [A + "company/module.mjs"]: reach("view"),
    [A + "company/module.md"]: "# company - fixture\n",
    [A + "company/selftest@worker/one.mjs"]: BODY,
    [A + "invoice/module.mjs"]: reach("company"),
    [A + "invoice/selftest@worker/one.mjs"]: BODY,
    [A + "billing/module.mjs"]: "export default function () {}\n",
    [A + "billing/selftest@worker/stored.mjs"]: "export default async function () {\n    this.ingress.ontest.extra(ß.module.database);\n}\n",
    [A + "shared/module.mjs"]: "export default function () {}\n",
    [A + "shared/selftest/everywhere.mjs"]: BODY,
    [A + "shared/selftest@servers/single.mjs"]: 'export const once = "role";\n' + BODY,
    "@system-modules/guards/selftest@worker/tree.mjs": 'export const treeWide = "walks the tree";\n' + BODY,
    "@system-modules/tester@dev/selftest@worker/offline-gates.mjs": 'export const treeWide = "runs the gates";\nexport const ownDriveOnly = "15 s";\n' + BODY,
    "app-migration-modules/2026-01-01-move/migration.json": "{}",
    "app-migration-modules/2026-01-01-move/selftest@worker/moved.mjs": BODY,
};

// One fake thread CLI. fixture/<thread>.json holds how it answers, see set() below; fixture/calls.log gets each call.
const CLIENT = `import fs from "node:fs";
import path from "node:path";
const command = (await import(${JSON.stringify(pathToFileURL(path.join(PROJECT, "@system-modules/cli/run/command.mjs")).href)})).default;
const [thread, ...args] = process.argv.slice(2);
const dir = import.meta.dirname;
const own = JSON.parse(fs.readFileSync(path.join(dir, thread + ".json"), "utf8"));
const value = (name) => args.find((a) => a.startsWith("--" + name + "="))?.slice(name.length + 3);
fs.appendFileSync(path.join(dir, "calls.log"), JSON.stringify([thread, ...(args[0] === "eval" ? ["eval"] : args)]) + "\\n");
const write = (text, code) => process.stdout.write(text, () => process.exit(code));
const reply = async (answer) => {
    const { response, exitCode } = await command.call({ cli: async () => ({ selftest: answer }) }, { args });
    write(response + "\\n", exitCode);
};
// A held request ends with the fixture, also when its case failed.
const until = async (file) => {
    while (!fs.existsSync(path.join(dir, file))) {
        if (!fs.existsSync(dir)) process.exit(1);
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
};
const lifecycle = own.lifecycle ?? "service";
const needsTests = !own.absent && args[0] !== "eval" && !value("cancel");
const { line } = needsTests && await import(${JSON.stringify(pathToFileURL(path.join(PROJECT, "@system-modules/selftest-cli/hooks/clicmd.selftest.mjs")).href)});
const { plan } = needsTests && await import(${JSON.stringify(pathToFileURL(path.join(PROJECT, "@boilerplate-loaders/selftest/include/select.mjs")).href)});
const tests = new Map(own.tests.filter((t) => !own.unregistered?.includes(t.key)).map((t) => [t.key, t]));
const options = { filter: args.slice(1).filter((a) => !a.startsWith("--")), benchmarks: args.includes("--benchmarks"), skipHeavy: args.includes("--skip-heavy") };
if (own.absent) {
    process.stderr.write("connect ECONNREFUSED ipc.socket\\n");
    process.exit(1);
} else if (args[0] === "eval") {
    const state = { identity: own.identity ?? "1:1", mode: own.mode ?? "development", ready: own.ready ?? true, ephemeral: false, task: lifecycle === "task", running: false, inFlight: [], request: false };
    await reply(JSON.stringify({ ...state, features: ["filters", "list", "inventory", "skip-heavy", "first", "progress", "cancel"] }));
} else if (value("cancel")) {
    fs.writeFileSync(path.join(dir, "cancelled"), "");
    await reply("cancelled");
} else if (args.includes("--inventory-json")) {
    const planned = new Map(plan(tests, new Map(), { ...options, filter: [] }, thread).map((e) => [e.test, e]));
    const entries = [...tests.values()].map((t) => {
        const p = planned.get(t.key);
        return { ...t, selected: p?.run === true, skipped: p?.skipped === true, skipReason: p?.reason ?? null };
    });
    // What happens between the plan and the first request.
    for (const [file, text] of Object.entries(own.afterInventory ?? {})) fs.writeFileSync(path.join(dir, "../..", file), text);
    await reply(JSON.stringify({ lifecycle, roles: own.roles, pending: 0, duplicateKeys: [], tests: entries }));
} else {
    const results = plan(tests, new Map(), options, thread).map((e) => (e.run ? { test: e.test, pass: true, ms: 17, ...own.results?.[e.test] } : e));
    const emit = (r) => fs.appendFileSync(value("progress"), line(r).split("\\n")[0] + "\\n");
    if (own.wait) await until(own.wait);
    if (own.hold) {
        await until("cancelled");
        for (const r of results.slice(1)) Object.assign(r, { pass: undefined, skipped: true, reason: "not run: run cancelled (--cancel)", ms: 0 });
        results.push({ test: "(cancelled)", pass: false, ms: 0, error: "the run was cancelled; not started: " + (results.slice(1).map((r) => r.test).join(" ") || "none") });
    }
    if (own.raw) write(own.raw.text, own.raw.code);
    else {
        results.forEach(emit);
        const failed = results.filter((r) => r.pass === false).length;
        const text = [...results.map(line), thread + ": " + results.length + " tests, " + failed + " failed"].join("\\n");
        await reply(failed > 0 ? new Error(text) : text);
    }
}
`;

const text = (stream) =>
    new Promise((resolve) => {
        let all = "";
        stream.setEncoding("utf8").on("data", (chunk) => (all += chunk));
        stream.once("end", () => resolve(all));
    });

export function createApp(name) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selftest-affected-" + name + "-"));
    const root = path.join(tmp, "app");
    const at = (file) => path.join(root, file);
    const env = { ...process.env, NODE_ENV: "development", STAGE_SELFTEST_TIMES: "0.1 2 5 5" };
    const children = new Set();
    const start = (...args) => {
        const child = spawn("bash", ["@boilerplate/tooling/tests.sh", ...args, "--candidate", root], { cwd: PROJECT, env, stdio: ["ignore", "pipe", "pipe"] });
        children.add(child);
        child.once("close", () => children.delete(child));
        return child;
    };
    const read = (file) => (fs.existsSync(at(file)) ? fs.readFileSync(at(file), "utf8") : null);
    const write = (file, text, mode) => {
        fs.mkdirSync(path.dirname(at(file)), { recursive: true });
        fs.writeFileSync(at(file), text, { mode });
    };
    const app = {
        root,
        tmp,
        read,
        write,
        original: (file) => TREE[file],
        remove: (file) => fs.rmSync(at(file), { recursive: true, force: true }),
        start,
        // The end of a started command; with --json `json` is the whole standard output, parsed.
        async ended(child, args) {
            const [out, err, status] = await Promise.all([text(child.stdout), text(child.stderr), new Promise((resolve) => child.once("close", resolve))]);
            const isJson = args.includes("--json") || args.includes("--inspect");
            return { status, out, err, json: isJson ? JSON.parse(out) : null };
        },
        run: (...args) => app.ended(start(...args), args),
        plan: (...args) => app.run("--affected", "--plan", "--json", ...args),
        async baseline() {
            const res = await app.run("--inspect", "snapshot");
            assert.equal(res.status, 0, res.err + JSON.stringify(res.json.warnings));
            write("runtime/selftest-affected/baseline.json", res.out);
        },
        // Boots the fake threads with the tests of the tree as it is now, as a deployment does; the task thread has ended.
        async boot() {
            const { json } = await app.run("--inspect", "inventory");
            for (const [thread, t] of Object.entries(json.threads)) {
                const tests = Object.values(t.tests).map(({ source, collection, module, ...rest }) => ({
                    ...rest,
                    collection,
                    module,
                    file: source.slice((collection + "/" + module + "/").length),
                }));
                write(
                    "runtime/fixture/" + thread + ".json",
                    JSON.stringify({ lifecycle: t.lifecycle, roles: t.roles, tests, absent: t.lifecycle === "task", unregistered: ["2026-01-01-move/moved"] }),
                );
                write(
                    "runtime/processes/cli/Dev." + thread,
                    "#!/bin/bash\nexec '" + process.execPath + "' '" + at("runtime/fixture/client.mjs") + "' " + thread + ' "$@"\n',
                    0o755,
                );
            }
            write("runtime/fixture/client.mjs", CLIENT);
        },
        // How one thread answers from now on: { identity, ready, mode, absent, unregistered, afterInventory, results: { <key>: {...} }, raw, wait, hold }. `wait` names the file in fixture/ that ends it.
        set(thread, more) {
            write("runtime/fixture/" + thread + ".json", JSON.stringify({ ...JSON.parse(read("runtime/fixture/" + thread + ".json")), ...more }));
        },
        // The calls of one command, or since the last question; `executions` are the ones that run tests, as { thread: [keys] }.
        calls() {
            const all = (read("runtime/fixture/calls.log") ?? "")
                .split("\n")
                .filter(Boolean)
                .map((text) => JSON.parse(text));
            app.remove("runtime/fixture/calls.log");
            const runs = all.filter((c) => c[1] === "selftest" && !c.some((a) => a === "--inventory-json" || a === "--list" || a.startsWith("--cancel=")));
            const filters = (c) => c.slice(2).filter((a) => !a.startsWith("--"));
            assert.ok(
                runs.every((c) => filters(c).length > 0 && filters(c).every((a) => a.startsWith("="))),
                "every request names exact keys",
            );
            assert.equal(new Set(runs.map((c) => c[0])).size, runs.length, "one request for each thread");
            return { all, threads: new Set(all.map((c) => c[0])), executions: Object.fromEntries(runs.map((c) => [c[0], filters(c).map((a) => a.slice(1))])) };
        },
        state: () => JSON.parse(read("runtime/selftest-affected/state.json") ?? '{"unresolved":[]}').unresolved.map((u) => u.thread + " " + u.key + " " + u.outcome),
        // Ends a command that a failed case left, which would make the directories again.
        async close() {
            const left = [...children].map((child) => new Promise((resolve) => child.once("exit", resolve)));
            for (const child of children) child.kill("SIGKILL");
            await Promise.all(left);
            fs.rmSync(tmp, { recursive: true, force: true });
        },
    };
    for (const [file, text] of Object.entries(TREE)) write(file, text);
    return app;
}
