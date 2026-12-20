#!/usr/bin/env node
// @DOC Offline regression of the resource evidence of the incremental selftests: the real format collector and the real commands over a fixture application; a failed, missing or unversioned read never ends as an empty plan, and no raw value reaches an output.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import cliCommand from "../../@system-modules/cli/run/command.mjs";
import { collectLive, contractOf } from "./format-evidence.mjs";
import { loadParser } from "./import-specifiers.mjs";
import { diffSnapshots, snapshotTree } from "./selftest-diff.mjs";
import { buildCodeGraph } from "./selftest-graph.mjs";
import { buildStaticInventory, discoverThreadRegistry } from "./selftest-inventory.mjs";
import { publicPath } from "./selftest-paths.mjs";
import { computeResourceImpact } from "./selftest-resource-impact.mjs";
import { buildResourceSnapshot } from "./selftest-resources.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const EXEC = path.join(path.dirname(SELF), "selftest-exec.mjs");
const SECRET = "SENTINEL_s3cr3t_998877";
const PERSON = "sentinel.person@example.invalid";
const parser = loadParser();
if (parser === null) process.exit(spawnSync(process.execPath, ["--expose-internals", SELF], { stdio: "inherit" }).status ?? 1);

function writeFiles(root, map) {
    for (const [rel, content] of Object.entries(map)) {
        const full = path.join(root, rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, typeof content === "string" ? content : JSON.stringify(content));
    }
}

// The part of ß that collectLive reads. rows: { <collection>: { format, flags, indexes } }, definitions: the stored
// documents, or an Error that the read throws. An indexes value that is an Error is thrown too.
function fakeRuntime(rows, definitions = []) {
    const give = async (value) => {
        if (value instanceof Error) throw value;
        return value;
    };
    const handle = (name) => {
        const row = rows[name] ?? {};
        const driver = { indexes: () => give(row.indexes ?? []), estimatedDocumentCount: () => give(1), find: () => ({ toArray: () => give(definitions) }) };
        return Object.assign(() => driver, { flags: () => ({ list: () => row.flags ?? {} }), format: () => row.format ?? {}, pattern: { name: "basedata" } });
    };
    const database = Object.assign(() => ({ collections: () => Object.keys(rows), collection: handle }), { databases: () => ["main"] });
    return { DEFAULT_DATABASE: "main", database };
}
const collect = async (rows, definitions) => JSON.parse(JSON.stringify(await collectLive(fakeRuntime(rows, definitions), contractOf)));

const reads = (collection) => `export default async function () { return await ß.basedata("main").collection("${collection}").find({}); }\n`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selftest-resource-evidence-"));
try {
    const app = path.join(tmp, "app");
    writeFiles(app, {
        "deployment-scope.json": { applicationFiles: ["AppOne.mjs"] },
        "config/app.json": { retries: 3 },
        "@boilerplate/node-version": "22\n",
        "app-modules/base/threads.mjs": 'export default function () {\n    return { worker: { lifecycle: "service", roles: {} } };\n}\n',
        "app-modules/orders/selftest@worker/orders-read.mjs": reads("orders"),
        "app-modules/billing/run/write.mjs": 'export default async function () { await ß.basedata("main").collection("orders").save({ a: 1 }); }\n',
        "app-modules/billing/selftest@worker/billing.mjs": "export default async function () { await this.run.write(); }\n",
        "app-modules/links/selftest@worker/links-read.mjs": reads("links"),
        "app-modules/forms/documents/main.collections/orders.json": { collection: "orders" },
        // What this test reads is not proven, so the module that defines the collection keeps it.
        "app-modules/forms/selftest@worker/forms.mjs": "export default async function () { this.impose(ß.database); }\n",
        "app-modules/fixturemod/documents/sample.json": { hello: "world" },
        "app-modules/fixturemod/selftest@worker/fixture-only.mjs":
            'import fs from "node:fs";\nexport default async function () { return fs.readFileSync(new URL("../documents/sample.json", import.meta.url), "utf8"); }\n',
        "app-modules/acl/selftest@worker/rules.mjs": "export default async function () {}\n",
    });
    const registry = discoverThreadRegistry({ root: app, parser, dev: true });
    const inventory = buildStaticInventory({ root: app, registry, parser, options: { benchmarks: true } });
    const candidateGraph = buildCodeGraph({ root: app, parser, registry });
    const impact = (baselineResources, candidateResources, changes = []) =>
        computeResourceImpact({ diff: { changes }, baselineResources, candidateResources, inventory, candidateGraph });
    const keys = (result) => result.selected.map((s) => s.key);
    const codes = (result) => [...new Set(result.fallbacks.map((f) => f.code))];

    const text = { type: "String" };
    const rows = {
        collections: {},
        orders: { format: { title: text } },
        // The name of a contextual instance is generated, so no source names it.
        _orders__0a1b: { format: { title: text }, flags: { contextual_instance: true, contextual_template: "orders" } },
        links: { format: { order: { type: "ObjectId", source: { db: "main", col: "orders" } } } },
    };
    const stored = { collection: "orders", name: "Orders", permissions: [{ subject: PERSON, scope: ["read"] }], memo: SECRET };
    const evidence = await collect(rows, [stored]);
    assert.deepEqual(evidence.failures, []);
    const snapshot = (more = {}) => buildResourceSnapshot({ formatEvidence: evidence, ...more });
    const base = snapshot();

    // 1. The same input gives the same keys and digest, and no selection.
    assert.deepEqual(snapshot(), base);
    assert.equal(impact(base, snapshot()).mode, "empty");

    // 2. A UI edit that changes no field contract still selects readers, writers, the definition owner, the contextual
    // instance and the referrer (a { db, col } reference), each with its path.
    const edited = buildResourceSnapshot({ formatEvidence: await collect(rows, [{ ...stored, name: "Orders (renamed)" }]) });
    const ui = impact(base, edited);
    assert.equal(ui.mode, "bounded");
    assert.deepEqual(keys(ui), ["billing/billing", "forms/forms", "links/links-read", "orders/orders-read"]);
    const pathOf = (key) => ui.selected.find((s) => s.key === key).path.map((step) => step.node + " " + step.edge);
    assert.deepEqual(pathOf("billing/billing"), ["stored:main/orders modified", "app-modules/billing/run/write.mjs writer", "worker:billing/billing wiring:billing.run.write"]);
    assert.deepEqual(pathOf("links/links-read"), ["stored:main/orders resource-change", "format:main/links referenced-format-changed", "worker:links/links-read reader"]);
    assert.ok(ui.events.some((ev) => ev.key === "contextual:main/_orders__0a1b" && ev.change === "template-changed"));
    // A changed instance alone reaches the readers of its template.
    const instance = structuredClone(evidence);
    instance.collections.find((row) => row.collection === "_orders__0a1b").contract.title.mandatory = true;
    const instanceImpact = impact(base, buildResourceSnapshot({ formatEvidence: instance }));
    assert.deepEqual([instanceImpact.mode, keys(instanceImpact)], ["bounded", ["billing/billing", "forms/forms", "orders/orders-read"]]);
    // A removed format selects its referrer; a removed reference is an event of its own.
    const { orders: _orders, ...withoutOrders } = rows;
    assert.ok(keys(impact(base, buildResourceSnapshot({ formatEvidence: await collect(withoutOrders) }))).includes("links/links-read"));
    const unlinked = buildResourceSnapshot({ formatEvidence: await collect({ ...rows, links: { format: { order: text } } }, [stored]) });
    assert.ok(impact(base, unlinked).events.some((ev) => ev.key === "ref:main/links->main/orders" && ev.change === "removed"));
    // No site names this collection: the scope is unknown, not empty.
    assert.deepEqual(codes(impact(base, buildResourceSnapshot({ formatEvidence: await collect({ ...rows, nobody: {} }, [stored]) }))), ["unbounded-format-change"]);

    // 3. A seed edit changes the active format only where no stored definition wins, from the diff or a snapshot.
    const seed = "app-modules/forms/documents/main.collections/orders.json";
    const program = buildResourceSnapshot({ formatEvidence: await collect(rows) });
    const seedEdit = [{ kind: "modified", path: seed, oldPath: seed }];
    const shadowed = impact(base, base, seedEdit);
    assert.deepEqual([shadowed.mode, shadowed.events[0].change], ["empty", "seed-under-stored-definition"]);
    assert.equal(impact(snapshot({ fixtures: { [seed]: "a" } }), snapshot({ fixtures: { [seed]: "b" } })).mode, "empty");
    assert.ok(keys(impact(program, program, seedEdit)).includes("orders/orders-read"));
    // A helper file in the directory of a seed belongs to that seed.
    assert.ok(keys(impact(program, program, [{ kind: "added", path: seed.replace(".json", "/onSave.mjs") }])).includes("orders/orders-read"));

    // 4. What the collector could not read widens the plan on either side, and its error text stays out.
    const failure = new Error("not authorized: " + SECRET + " for " + PERSON);
    const partial = {
        definitions: await collect(rows, failure),
        indexes: await collect({ ...rows, orders: { ...rows.orders, indexes: failure } }, [stored]),
        rows: { ...evidence, failures: [failure.message] },
        absent: null,
    };
    assert.ok(JSON.stringify(partial).includes(SECRET), "the fixture must hold the sentinel");
    for (const [name, formatEvidence] of Object.entries(partial)) {
        const failed = buildResourceSnapshot({ formatEvidence });
        assert.ok(!JSON.stringify(failed).includes(SECRET) && !JSON.stringify(failed).includes(PERSON), name);
        for (const [side, result] of Object.entries({ baseline: impact(failed, base), candidate: impact(base, failed) })) {
            assert.ok(codes(result).includes("inaccessible-data"), name);
            assert.ok(result.fallbacks[0].reason.startsWith(side + " resource snapshot: "), name + " names the " + side);
        }
    }
    for (const [side, result] of Object.entries({ baseline: impact(snapshot({ stale: true }), base), candidate: impact(base, snapshot({ stale: true })) }))
        assert.deepEqual(result.fallbacks, [{ code: "stale-resource-snapshot", reason: side + " resource snapshot: marked stale", path: [] }]);

    // 5. A count proves existence, not membership. A volatile baseline widens too.
    const query = (more) => snapshot({ queries: [{ database: "main", collection: "orders", name: "pending", ...more }] });
    const same = query({ matchCount: 2 });
    assert.deepEqual(codes(impact(same, same)), ["volatile-resource"]);
    assert.ok(impact(same, query({ matchCount: 2, versionId: "v1" })).fallbacks[0].reason.endsWith("(baseline)"));
    assert.equal(impact(query({ matchCount: 2, versionId: "v1" }), query({ matchCount: 2, versionId: "v1" })).mode, "empty");
    assert.deepEqual(keys(impact(query({ matchCount: 2, versionId: "v1" }), query({ matchCount: 2, versionId: "v2" }))), ["billing/billing", "forms/forms", "orders/orders-read"]);
    assert.equal(impact(query({ absenceCheck: true, matchCount: 2 }), query({ absenceCheck: true, matchCount: 3 })).mode, "empty");
    const insert = impact(query({ absenceCheck: true, matchCount: 0 }), query({ absenceCheck: true, matchCount: 1 }));
    assert.deepEqual([insert.mode, insert.events[0].change, keys(insert)], ["bounded", "query-became-non-empty", ["billing/billing", "forms/forms", "orders/orders-read"]]);
    assert.deepEqual(codes(impact(query({ absenceCheck: true }), query({ absenceCheck: true }))), ["volatile-resource"]);
    assert.deepEqual(codes(impact(base, snapshot({ volatileInputs: [{ key: "clock", reason: SECRET }] }))), ["volatile-resource"]);

    // 6. A permission reaches the module of its scope, else it widens; a configuration or environment change widens.
    const acl = impact(snapshot({ permissions: { acl: ["read"] } }), snapshot({ permissions: { acl: ["write"] } }));
    assert.deepEqual([acl.mode, keys(acl)], ["bounded", ["acl/rules"]]);
    assert.deepEqual(codes(impact(snapshot({ permissions: { none: 1 } }), snapshot({ permissions: { none: 2 } }))), ["unbounded-permission-change"]);
    assert.deepEqual(codes(impact(snapshot({ config: { "app.json": "1" } }), snapshot({ config: { "app.json": "2" } }))), ["unbounded-config-change"]);
    assert.deepEqual(codes(impact(snapshot({ env: { MODE: "1" } }), snapshot({ env: { MODE: "2" } }))), ["unbounded-env-change"]);
    const sample = "app-modules/fixturemod/documents/sample.json";
    const fixture = impact(base, base, [{ kind: "modified", path: sample, oldPath: sample }]);
    assert.deepEqual([fixture.mode, keys(fixture)], ["bounded", ["fixturemod/fixture-only"]]);

    // 7. The commands: capture both sides, compare them, and name the side of each bad file. `empty` needs two good files.
    const out = path.join(tmp, "out");
    const proof = path.join(app, "runtime/log/current/threads/AppOne.builder/current/tested-release.sha256");
    fs.mkdirSync(path.dirname(proof), { recursive: true });
    const cli = (...args) => {
        const run = spawnSync(process.execPath, [EXEC, "--candidate", app, ...args], { encoding: "utf8", cwd: tmp });
        assert.ok(!(run.stdout + run.stderr).includes(SECRET) && !(run.stdout + run.stderr).includes(PERSON), "a sentinel is in the output of " + args.join(" "));
        return run;
    };
    const capture = (name, formats) => {
        writeFiles(out, { [name + ".formats"]: formats });
        const run = cli("--inspect", "resources", "--formats", path.join(out, name + ".formats"));
        writeFiles(out, { [name + ".json"]: run.stdout });
        return run.status;
    };
    const none = { version: 1, defaultDatabase: "main", collections: [], failures: [] };
    assert.equal(capture("good", none), 0);
    assert.equal(capture("failed", { ...none, failures: ["Cannot read main.items " + SECRET] }), 1);
    assert.equal(capture("unavailable", "unavailable " + SECRET), 1);
    assert.equal(cli("--inspect", "resources").status, 1, "no format evidence is a failed read");
    const good = JSON.parse(fs.readFileSync(path.join(out, "good.json"), "utf8"));
    assert.ok(good.resources["seed:" + seed] && good.resources["fixture:" + publicPath(sample)] && good.resources["config:app.json"]);
    writeFiles(out, {
        "source.json": cli("--inspect", "snapshot").stdout,
        "text.json": SECRET,
        "null.json": "null",
        "schema.json": { ...good, schema: "selftest-resources/v0", problem: SECRET },
        "edited.json": { ...good, inaccessible: [SECRET] },
        "shape.json": { schema: good.schema, resources: null },
        "state.json": { schema: "selftest-affected-state/v1", unresolved: [{ thread: "worker", key: "acl/rules", outcome: "failed", run: "r1", reason: "found " + PERSON }] },
    });
    const at = (name) => path.join(out, name + ".json");
    const plan = (baseline, candidate, ...more) => {
        const sides = [...(baseline === null ? [] : ["--baseline-resources", at(baseline)]), ...(candidate === null ? [] : ["--resources", at(candidate)])];
        const run = cli("--affected", "--plan", "--json", "--baseline", at("source"), ...sides, ...more);
        const { status: state, change, fallbacks, selected } = JSON.parse(run.stdout).plan;
        return { status: run.status, state, data: change.data, fallbacks, selected };
    };
    assert.deepEqual(plan("good", "good"), { status: 5, state: "empty", data: { changes: [], uncertainties: [] }, fallbacks: [], selected: [] });
    for (const bad of ["failed", "unavailable", "missing", "text", "null", "schema", "edited", "shape", null]) {
        for (const [side, result] of Object.entries({ baseline: plan(bad, "good"), candidate: plan("good", bad) })) {
            // The data is no part of the module rule: the plan says that it is unknown, selects nothing for it and is not empty.
            assert.deepEqual([result.state, result.selected], ["selected", []], side + " " + bad);
            assert.ok(result.data.uncertainties[0].reason.startsWith(side + " resource snapshot: "), side + " " + bad + ": " + result.data.uncertainties[0].reason);
        }
    }
    const retry = plan("good", "good", "--state", at("state"));
    assert.deepEqual([retry.state, retry.selected.map((s) => s.key)], ["selected", ["acl/rules"]]);
    assert.equal(fs.existsSync(proof), false, "a plan writes no release proof");

    // 8. A receipt without config/ leaves the prior configuration unknown; a snapshot or a receipt that has it proves it.
    const tree = snapshotTree({ root: app });
    const withoutConfig = Object.fromEntries(Object.entries(tree.files).filter(([rel]) => !rel.startsWith("config/")));
    const receiptDiff = (files) => diffSnapshots({ baseline: { schema: 1, rootFiles: ["AppOne.mjs"], files }, candidate: tree });
    const unknown = receiptDiff(withoutConfig);
    assert.deepEqual([unknown.conservativeScope, unknown.changes, unknown.uncertainties.map((u) => u.code)], ["full", [], ["unknown-prior-config"]]);
    for (const known of [receiptDiff(tree.files), diffSnapshots({ baseline: tree, candidate: tree })])
        assert.deepEqual([known.conservativeScope, known.uncertainties], ["none", []]);
    writeFiles(app, { "config/auth-token.json": { token: SECRET } });
    assert.equal(capture("sensitive", none), 0);
    assert.ok(plan("sensitive", "sensitive").data.changes.some((c) => c.change === "volatile" && c.key === "config:auth-token.json"));

    // 9. The documented capture: the CLI prints the value and its closing line. Only that line of a success is taken off.
    const line = JSON.stringify(none);
    const reply = async (value) => {
        const { response, exitCode } = await cliCommand.call({ cli: async () => ({ eval: value }) }, { args: ["eval"] });
        return { text: response + "\n", exitCode };
    };
    const success = await reply(line);
    assert.deepEqual([success.exitCode, success.text.split("\n").length], [0, 3]);
    assert.equal(capture("framed", success.text), 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(at("framed"), "utf8")).resources, JSON.parse(fs.readFileSync(at("sensitive"), "utf8")).resources);
    const refused = {
        "a failure banner": (await reply(new Error(line))).text,
        "text after the closing line": success.text + "more\n",
        "text before the closing line": line + "\nmore\n... DONE\n",
        "two closing lines": success.text + "... DONE\n",
        "a part of the value": success.text.slice(10),
        "a row without a name": line.replace('"collections":[]', '"collections":[{}]'),
        "a stored row without its definition": line.replace(
            '"collections":[]',
            '"collections":[{"database":"main","collection":"a","source":"stored","contract":{},"indexes":[]}]',
        ),
        "a row without a contract": line.replace('"collections":[]', '"collections":[{"database":"main","collection":"a","source":"program","indexes":[]}]'),
        "partial evidence": (await reply(JSON.stringify({ ...none, failures: ["Cannot read"] }))).text,
    };
    for (const [what, text] of Object.entries(refused)) {
        assert.notEqual(text, line, what);
        assert.equal(capture("refused", text), 1, what);
        assert.ok(JSON.parse(fs.readFileSync(at("refused"), "utf8")).inaccessible.length > 0, what);
    }

    process.stdout.write("test-selftest-resource-evidence OK\n");
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}
