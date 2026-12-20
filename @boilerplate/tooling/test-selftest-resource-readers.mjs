#!/usr/bin/env node
// @DOC Offline regression of the mapping from a resource change to selftests: every access form and the full path to a test of another module, the proof that isolates a test, the comparison of two snapshots, and file names that can identify a person.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadParser } from "./import-specifiers.mjs";
import { captureTree } from "./selftest-candidate.mjs";
import { diffSnapshots, snapshotTree } from "./selftest-diff.mjs";
import { formatExplanation } from "./selftest-explain.mjs";
import { buildCodeGraph } from "./selftest-graph.mjs";
import { buildStaticInventory } from "./selftest-inventory.mjs";
import { publicPath } from "./selftest-paths.mjs";
import { buildSelftestPlan } from "./selftest-plan.mjs";
import { computeResourceImpact } from "./selftest-resource-impact.mjs";
import { buildResourceSnapshot } from "./selftest-resources.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const PERSON = "sentinel.person@example.invalid";
const parser = loadParser();
if (parser === null) process.exit(spawnSync(process.execPath, ["--expose-internals", SELF], { stdio: "inherit" }).status ?? 1);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selftest-resource-readers-"));
const app = path.join(tmp, "app");
const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(app, rel)), { recursive: true });
    fs.writeFileSync(path.join(app, rel), text);
};
const body = (text) => "export default async function () { " + text + " }\n";
const opens = (call) => body('return await ß.database("main")' + call + ";");
const COUNTRY = "app-modules/orders/documents/countries/test.json";
try {
    const files = {
        "deployment-scope.json": JSON.stringify({ applicationFiles: ["AppOne.mjs"] }),
        // Each module reads the collection with its own name, in another form.
        "app-modules/logs/selftest@worker/driver.mjs": opens('.collection("logs")().countDocuments({})'),
        "app-modules/marks/selftest@worker/constant.mjs": 'const NAME = "marks";\n' + opens(".collection(NAME).find({})"),
        "app-modules/notes/selftest@worker/handle.mjs": body('const db = ß.database("main"); return await db.collection(`notes`).find({});'),
        "app-modules/joins/selftest@worker/stage.mjs": opens(
            '.collection("left").aggregate([{ $lookup: { from: "right", as: "r" } }, { $merge: { into: { db: "main", coll: "merged" } } }])',
        ),
        "app-modules/orders/include/read.mjs": 'export const read = () => ß.database("main").collection("orders").find({});\n',
        "app-modules/orders/selftest@worker/check.mjs": opens('.collection("orders").find({})'),
        "app-modules/orders/selftest@worker/fixture-only.mjs":
            'import fs from "node:fs";\n' + body('return fs.readFileSync(new URL("../documents/countries/test.json", import.meta.url), "utf8");'),
        "app-modules/orders/selftest@worker/unproven.mjs": body("return this.resource;"),
        [COUNTRY]: "{}",
        "app-modules/integrity/run/audit.mjs": 'import { read } from "../../orders/include/read.mjs";\nexport default async function () { return await read(); }\n',
        "app-modules/integrity/selftest@worker/audit.mjs": body("return await this.run.audit();"),
        "app-modules/integrity/selftest@worker/plain.mjs": 'import assert from "node:assert/strict";\n' + body("assert.equal(1, 1);"),
    };
    for (const [rel, text] of Object.entries(files)) put(rel, text);
    const registry = { dev: true, threads: { worker: { lifecycle: "service", roles: {} } } };
    const tools = () => ({ inventory: buildStaticInventory({ root: app, registry, parser }), candidateGraph: buildCodeGraph({ root: app, parser, registry }) });
    let current = tools();
    const plan = (baselineResources, candidateResources, diff = {}) => computeResourceImpact({ ...current, baselineResources, candidateResources, diff: { changes: [], ...diff } });
    const codes = (result) => [...new Set(result.fallbacks.map((f) => f.code))];
    const row = (collection, more) => ({ database: "main", collection, source: "program", contract: {}, indexes: [], ...more });
    const snapshot = ({ rows = [row("orders")], defaultDatabase = "main", ...more } = {}) =>
        buildResourceSnapshot({ formatEvidence: { version: 1, defaultDatabase, failures: [], collections: rows }, ...more });
    // The plan for a record that enters an empty query of one collection.
    const insert = (collection, rows) => plan(...[0, 1].map((matchCount) => snapshot({ rows, queries: [{ collection, matchCount, absenceCheck: true }] })));
    const bounded = (result, keys, note) => assert.deepEqual([result.mode, result.selected.map((s) => s.key)], ["bounded", keys], note);
    const pathOf = (result, key) =>
        result.selected
            .find((s) => s.key === key)
            .path.slice(1)
            .map((step) => step.node + " " + step.edge);

    // 1. Every access form gives its reader. A collection that no test reaches widens, it does not end as empty.
    bounded(insert("logs"), ["logs/driver"]);
    bounded(insert("marks"), ["marks/constant"]);
    bounded(insert("notes"), ["notes/handle"]);
    for (const collection of ["left", "right", "merged"]) bounded(insert(collection), ["joins/stage"]);
    assert.deepEqual([insert("nobody").mode, codes(insert("nobody"))], ["full", ["unbounded-query-change"]]);

    // 2. The readers of a collection are followed into other modules, and the plan shows each step.
    const stored = (name) => snapshot({ rows: [row("orders", { source: "stored", definition: { name } })] });
    const orders = ["integrity/audit", "orders/check", "orders/unproven"];
    const edited = plan(stored("a"), stored("b"));
    bounded(edited, orders);
    assert.deepEqual(pathOf(edited, "integrity/audit"), [
        "app-modules/orders/include/read.mjs reader",
        "app-modules/integrity/run/audit.mjs import",
        "worker:integrity/audit wiring:integrity.run.audit",
    ]);

    // 3. Inside one module a data change leaves the fixture test out, and a fixture change the data test. A test with
    // unknown reads stays in both, and the reason says why.
    const inserted = insert("orders");
    bounded(inserted, orders);
    assert.match(inserted.selected.at(-1).reason, /kept, what it reads is not proven: a value of `this` in line 1 of app-modules\/orders\/selftest@worker\/unproven\.mjs$/);
    const fixture = plan(...["1", "2"].map((text) => snapshot({ fixtures: { [COUNTRY]: text } })));
    bounded(fixture, ["orders/fixture-only", "orders/unproven"]);
    assert.deepEqual(pathOf(fixture, "orders/fixture-only"), ["worker:orders/fixture-only file-reference"]);
    bounded(plan(null, null, { changes: [{ kind: "modified", path: publicPath(COUNTRY), oldPath: publicPath(COUNTRY) }] }), ["orders/fixture-only", "orders/unproven"]);

    // 4. A contextual instance has the readers of its template, also for its records.
    const instance = [row("orders"), row("_orders__abc", { source: "contextual", template: "orders" })];
    bounded(insert("_orders__abc", instance), orders);

    // 5. Two read contracts of one query both stay, in either order. Two reads that disagree widen.
    const exists = { collection: "orders", matchCount: 1, absenceCheck: true };
    const records = { collection: "orders", matchCount: 1 };
    for (const queries of [
        [records, exists],
        [exists, records],
    ]) {
        assert.equal(Object.keys(snapshot({ queries }).resources).filter((key) => key.startsWith("query:")).length, 2);
        assert.deepEqual(codes(plan(snapshot({ queries }), snapshot({ queries }))), ["volatile-resource"]);
        const versioned = queries.map((q) => (q === records ? { ...q, versionId: "v1" } : q));
        assert.equal(plan(snapshot({ queries: versioned }), snapshot({ queries: versioned })).mode, "empty");
    }
    const disagree = [exists, { ...exists, matchCount: 0 }];
    assert.equal(snapshot({ queries: disagree }).digest, snapshot({ queries: disagree.toReversed() }).digest);
    assert.deepEqual(codes(plan(snapshot({ queries: disagree }), snapshot({ queries: disagree }))), ["volatile-resource"]);
    const filtered = (filter) => Object.keys(snapshot({ queries: [{ ...exists, filter }] }).resources).find((key) => key.startsWith("query:"));
    assert.equal(new Set([filtered({ a: /x/ }), filtered({ a: /y/ }), filtered({ a: {} }), filtered({ a: undefined })]).size, 4);

    // 6. The order of the keys is a part of an index and of a stored definition. The order of the index list is not.
    const index = (...keys) => snapshot({ rows: [row("orders", { indexes: keys.map((key, i) => ({ name: "i" + i, key, unique: false })) })] });
    bounded(plan(index({ a: 1, b: 1 }), index({ b: 1, a: 1 })), orders);
    const two = [row("orders", { indexes: ["x", "y"].map((name) => ({ name, key: { [name]: 1 } })) })];
    assert.equal(snapshot({ rows: two }).digest, snapshot({ rows: [{ ...two[0], indexes: two[0].indexes.toReversed() }] }).digest);
    bounded(plan(stored({ sort: { a: 1, b: 1 } }), stored({ sort: { b: 1, a: 1 } })), orders);
    // Every recorded field counts, not only the digest of the contract.
    bounded(plan(snapshot(), snapshot({ rows: [row("orders", { source: "stored", definition: {} })] })), orders);

    // 7. Another default database widens. Equal snapshots stay empty.
    assert.deepEqual(codes(plan(snapshot(), snapshot({ defaultDatabase: "other" }))), ["default-database-changed"]);
    assert.equal(plan(snapshot(), snapshot()).mode, "empty");

    // 8. A seed for every database is inactive only where every database with the collection has a stored definition.
    const seed = { changes: [{ kind: "modified", path: "app-modules/orders/documents/.collections/orders.json", oldPath: null }] };
    const copies = (...sources) => snapshot({ rows: sources.map((source, i) => row("orders", { database: "db" + i, source })) });
    assert.equal(plan(copies("stored", "stored"), copies("stored", "stored"), seed).mode, "empty");
    bounded(plan(copies("stored", "program"), copies("stored", "program"), seed), orders);

    // 9. A receipt without config/ proves no prior configuration, also when the candidate has none.
    const receipt = { schema: 1, rootFiles: ["AppOne.mjs"], files: snapshotTree({ root: app }).files };
    const unknown = diffSnapshots({ baseline: receipt, candidate: snapshotTree({ root: app }) });
    assert.deepEqual([unknown.conservativeScope, unknown.changes, unknown.uncertainties.map((u) => u.code)], ["full", [], ["unknown-prior-config"]]);

    // 10. The name of a data file stays out of the snapshots, the diff, the plan and the explanation, also where the file
    // cannot be read and where a baseline has the name. The keys are stable and different.
    const person = "app-modules/orders/documents/users/" + PERSON + ".json";
    const nested = "app-modules/orders/documents/main.collections/orders/" + PERSON + ".mjs";
    const before = snapshotTree({ root: app });
    put(person, "{}");
    put(nested, "export default {}; (\n");
    fs.symlinkSync("missing", path.join(app, "app-modules/orders/documents/users/" + PERSON + ".broken.json"));
    current = tools();
    const after = snapshotTree({ root: app });
    const resources = snapshot({ fixtures: { [person]: "1", [nested]: "1", [person + ".json"]: "1" } });
    assert.equal(Object.keys(resources.resources).length, 4);
    const raw = { ...receipt, files: { ...receipt.files, [person]: { sha256: "0", mode: 0o644 }, ["../" + PERSON]: {} } };
    const tree = captureTree({ root: app, application: "AppOne", parser });
    assert.equal(tree.content, null, "a file that does not parse gives no module content");
    const outputs = [after, resources, tree];
    for (const baseline of [before, raw, { ...raw, files: { [person]: { sha256: "0" } } }, { ...before, warnings: [PERSON] }]) {
        const diff = diffSnapshots({ baseline, candidate: after });
        const result = buildSelftestPlan({ inventory: current.inventory, diff, before: tree.content, after: tree.content });
        outputs.push(diff, result, formatExplanation(result));
    }
    assert.ok(current.candidateGraph.failures.join().includes(PERSON), "the fixture must have a file that the graph cannot read");
    for (const output of outputs) assert.ok(!JSON.stringify(output).includes("sentinel"), "a file name of a record is in an output");
    assert.ok(after.warnings[0].endsWith(": ENOENT"));
    for (const rel of [person, nested, COUNTRY]) assert.equal(publicPath(publicPath(rel)), publicPath(rel));
    assert.match(publicPath(person), /^app-modules\/orders\/documents\/users\/doc-[0-9a-f]{16}\.json$/);
    assert.equal(publicPath("app-modules/orders/documents/main.collections/orders.json"), "app-modules/orders/documents/main.collections/orders.json");

    // 11. Code with a computed collection name can read every collection. Its consumers are selected, but they prove no
    // reader, so a collection that only they can read still widens.
    put("app-modules/generic/run/load.mjs", 'export default async function (name) { return await ß.database("main").collection(name).find({}); }\n');
    put("app-modules/generic/selftest@worker/load.mjs", body('return await this.run.load("orders");'));
    fs.rmSync(path.join(app, nested));
    current = tools();
    const computed = insert("orders");
    bounded(computed, ["generic/load", ...orders]);
    assert.match(computed.selected[0].reason, /kept, line 1 of app-modules\/generic\/run\/load\.mjs opens a collection with a computed name$/);
    assert.deepEqual(codes(insert("nobody")), ["unbounded-query-change"]);

    // 12. The proof holds only for what the code graph follows too: each test here reads the records or the fixture in a
    // form that only one of the two scanners resolves, or that neither does.
    const read = (how) => body("return (await import(" + how + ")).read();");
    put("app-modules/orders/documents/countries.json", "{}");
    fs.rmSync(path.join(app, "app-modules/generic"), { recursive: true });
    const data = {
        constant: 'const FILE = "../include/read.mjs";\n' + read("FILE"),
        template: read("`../include/read.mjs`"),
        url: read('new URL("../include/read.mjs", import.meta.url)'),
    };
    const unclear = { member: body('return await this["run"].late();'), service: body('return await ß.report("main").collection("other").find({});') };
    const refs = { encoded: "countries/%74est.json", query: "countries/test.json?v=1", directory: "countries" };
    for (const [name, text] of Object.entries({ ...data, ...unclear })) put("app-modules/orders/selftest@worker/late-" + name + ".mjs", text);
    for (const [name, text] of Object.entries(data)) put("app-modules/far/selftest@worker/" + name + ".mjs", text.replace("../include", "../../orders/include"));
    for (const [name, ref] of Object.entries(refs))
        put(
            "app-modules/orders/selftest@worker/ref-" + name + ".mjs",
            'import fs from "node:fs";\n' + body('return fs.existsSync(new URL("../documents/' + ref + '", import.meta.url));'),
        );
    current = tools();
    const late = insert("orders").selected.map((s) => s.key);
    for (const name of Object.keys(data)) assert.ok(late.includes("orders/late-" + name) && late.includes("far/" + name), name);
    for (const name of Object.keys(unclear)) assert.ok(late.includes("orders/late-" + name), name);
    const refKeys = plan(...["1", "2"].map((text) => snapshot({ fixtures: { [COUNTRY]: text } }))).selected.map((s) => s.key);
    for (const name of Object.keys(refs)) assert.ok(refKeys.includes("orders/ref-" + name), name);
    assert.ok(!late.includes("orders/ref-directory") && !late.includes("integrity/plain"), "a proven test stays out");

    // 13. A test that reads a seed file depends on the file, also under a stored definition. It is no consumer of the format.
    const SEED = "app-modules/shop/documents/main.collections/goods.json";
    put(SEED, "{}");
    put("app-modules/shop/selftest@worker/goods.mjs", opens('.collection("goods").find({})'));
    put("app-modules/shop/selftest@worker/unproven.mjs", body("return this.resource;"));
    current = tools();
    const goods = (source) => snapshot({ rows: [row("goods", { source, definition: {} })] });
    const change = (source, kind) => plan(goods(source), goods(source), { changes: [{ kind, path: SEED, oldPath: kind === "modified" ? SEED : null }] });
    assert.equal(change("stored", "modified").mode, "empty");
    const load = 'JSON.parse(fs.readFileSync(new URL("../documents/main.collections/goods.json", import.meta.url), "utf8"))';
    put("app-modules/shop/selftest@worker/seed-file.mjs", 'import fs from "node:fs";\n' + body("return " + load + ";"));
    put(
        "app-modules/far/selftest@worker/seed-path.mjs",
        'import fs from "node:fs";\nimport path from "node:path";\n' +
            body('return fs.readFileSync(path.join(ß.CWD, "app-modules", "shop/documents/main.collections", "goods.json"));'),
    );
    put("app-modules/shop/run/seed.mjs", 'import seed from "../documents/main.collections/goods.json" with { type: "json" };\nexport default seed;\n');
    put("app-modules/far/selftest@worker/seed-import.mjs", 'import seed from "../../shop/run/seed.mjs";\n' + body("return seed;"));
    current = tools();
    for (const kind of ["added", "modified", "deleted"]) {
        const shadowed = change("stored", kind);
        bounded(shadowed, ["far/seed-import", "far/seed-path", "shop/seed-file", "shop/unproven"], kind);
        assert.deepEqual(shadowed.selected.find((s) => s.key === "shop/seed-file").path, [
            { node: "seed:" + SEED, edge: "seed-under-stored-definition" },
            { node: "worker:shop/seed-file", edge: "file-reference" },
        ]);
        bounded(change("program", kind), ["far/seed-import", "far/seed-path", "shop/goods", "shop/seed-file", "shop/unproven"], kind);
    }
    assert.deepEqual(pathOf(change("stored", "modified"), "far/seed-import"), ["app-modules/shop/run/seed.mjs import", "worker:far/seed-import import"]);
    const files14 = (sha) => snapshot({ rows: [row("goods", { source: "stored", definition: {} })], fixtures: { [SEED]: sha } });
    bounded(plan(files14("1"), files14("2")), ["far/seed-import", "far/seed-path", "shop/seed-file", "shop/unproven"]);
    // The readers of the file do not show who reads the collection.
    fs.rmSync(path.join(app, "app-modules/shop/selftest@worker/goods.mjs"));
    current = tools();
    assert.deepEqual(codes(change("program", "modified")), ["unbounded-seed-change"]);

    process.stdout.write("test-selftest-resource-readers OK\n");
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}
