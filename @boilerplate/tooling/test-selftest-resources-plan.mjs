#!/usr/bin/env node
// @DOC Offline fixture tests of the resource mapping of the incremental selftests (Selftests 03): formats, configuration, permissions, queries, fixtures and sensitive values.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadParser } from "./import-specifiers.mjs";
import { buildStaticInventory } from "./selftest-inventory.mjs";
import { buildCodeGraph } from "./selftest-graph.mjs";
import { buildResourceSnapshot } from "./selftest-resources.mjs";
import { computeResourceImpact } from "./selftest-resource-impact.mjs";

const SELF = fs.realpathSync(fileURLToPath(import.meta.url));
const parser = loadParser();
if (parser === null) {
    const res = spawnSync(process.execPath, ["--expose-internals", SELF], { stdio: "inherit" });
    process.exit(res.status ?? 1);
}

const REGISTRY = {
    dev: true,
    threads: {
        admin: { lifecycle: "service", roles: { servers: { build: "admin" } } },
        worker: { lifecycle: "service", roles: { servers: { build: "worker" } } },
    },
};

function writeFiles(root, map) {
    for (const [rel, content] of Object.entries(map)) {
        const full = path.join(root, rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, content);
    }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selftest-inc-03-04-"));
try {
    const app = path.join(tmp, "app");
    writeFiles(app, {
        "deployment-scope.json": JSON.stringify({ applicationFiles: ["DemoApp.mjs"] }),
        "config/app.json": JSON.stringify({ retries: 3 }),
        "app-modules/orders/fun/readOrders.mjs": 'export default async function () { return await ß.database("main").collection("orders").find({}); }\n',
        "app-modules/orders/selftest@worker/orders-read.mjs": 'export default async function () { return await ß.database("main").collection("orders").find({}); }\n',
        "app-modules/orders/selftest@worker/orders-heavy.mjs": 'export const heavy = "slow 90s";\nexport default async function () {}\n',
        "app-modules/invoices/selftest@worker/invoices-ref.mjs": 'export default async function () { return await ß.database("main").collection("invoices").find({}); }\n',
        "app-modules/ctx/selftest@worker/ctx-inst.mjs": 'export default async function () { return await ß.database("main").collection("orders_2026").find({}); }\n',
        "app-modules/fixturemod/documents/sample.json": JSON.stringify({ hello: "world" }),
        "app-modules/fixturemod/selftest@worker/fixture-only.mjs":
            'import fs from "node:fs";\nexport default async function () { return fs.readFileSync(new URL("../documents/sample.json", import.meta.url), "utf8"); }\n',
        "app-modules/acl/selftest@admin/permissions-check.mjs": "export default async function () {}\n",
    });

    const inv = buildStaticInventory({ root: app, registry: REGISTRY, parser, options: { benchmarks: true } });
    const graph = buildCodeGraph({ root: app, parser, registry: REGISTRY });

    const baseEvidence = {
        version: 1,
        defaultDatabase: "main",
        failures: [],
        collections: [
            { database: "main", collection: "orders", pattern: "basedata", source: "stored", format: { title: { type: "string" } }, indexes: [] },
            { database: "main", collection: "orders_2026", pattern: "basedata", source: "contextual", template: "orders", format: { title: { type: "string" } }, indexes: [] },
            {
                database: "main",
                collection: "invoices",
                pattern: "basedata",
                source: "program",
                format: { orderId: { type: "reference", source: { database: "main", collection: "orders" } } },
                indexes: [],
            },
        ],
    };

    const baseRes = buildResourceSnapshot({
        formatEvidence: baseEvidence,
        config: { "app.json": '{"retries":3}' },
        permissions: { acl: ["read"] },
        queries: [{ database: "main", collection: "orders", name: "pending", matchCount: 0, absenceCheck: true }],
    });

    // 3a. UI override (stored format changed, unchanged source) propagates to orders, contextual orders_2026, AND referencing invoices!
    const uiOverrideEvidence = structuredClone(baseEvidence);
    uiOverrideEvidence.collections[0].format.title.mandatory = true;
    const uiRes = buildResourceSnapshot({
        formatEvidence: uiOverrideEvidence,
        config: { "app.json": '{"retries":3}' },
        permissions: { acl: ["read"] },
        queries: [{ database: "main", collection: "orders", name: "pending", matchCount: 0, absenceCheck: true }],
    });
    const uiImp = computeResourceImpact({ baselineResources: baseRes, candidateResources: uiRes, inventory: inv, candidateGraph: graph });
    assert.equal(uiImp.mode, "bounded");
    const uiKeys = uiImp.selected.map((s) => s.key);
    assert.ok(uiKeys.includes("orders/orders-read"), "direct format reader must be selected");
    assert.ok(uiKeys.includes("ctx/ctx-inst"), "contextual template instance must be selected");
    assert.ok(uiKeys.includes("invoices/invoices-ref"), "referencing collection must be selected");
    assert.ok(!uiKeys.includes("fixturemod/fixture-only"), "independent fixture-only test must stay isolated");

    // 3b. Seed edit when stored UI definition wins is ignored for active format.
    const seedDiff = { changes: [{ kind: "modified", path: "app-modules/orders/documents/main.collections/orders.json" }] };
    const seedImp = computeResourceImpact({ diff: seedDiff, baselineResources: baseRes, candidateResources: baseRes, inventory: inv, candidateGraph: graph });
    assert.equal(seedImp.selected.length, 0, "stored definition wins over seed file change");

    // 3c. Referenced format removal propagates to referencing collection (`invoices`).
    const removedEvidence = structuredClone(baseEvidence);
    removedEvidence.collections.shift(); // remove `orders`
    const removedRes = buildResourceSnapshot({ formatEvidence: removedEvidence, config: { "app.json": '{"retries":3}' }, permissions: { acl: ["read"] }, queries: [{ database: "main", collection: "orders", name: "pending", matchCount: 0, absenceCheck: true }] });
    const removedImp = computeResourceImpact({ baselineResources: baseRes, candidateResources: removedRes, inventory: inv, candidateGraph: graph });
    assert.ok(removedImp.selected.some((s) => s.key === "invoices/invoices-ref"), "referenced format removal must select referencing tests");

    // 3d. Insert matching formerly empty query (`matchCount: 0 -> 1`) invalidates orders, NOT fixture-only.
    const queryRes = buildResourceSnapshot({
        formatEvidence: baseEvidence,
        config: { "app.json": '{"retries":3}' },
        permissions: { acl: ["read"] },
        queries: [{ database: "main", collection: "orders", name: "pending", matchCount: 1, absenceCheck: true }],
    });
    const qImp = computeResourceImpact({ baselineResources: baseRes, candidateResources: queryRes, inventory: inv, candidateGraph: graph });
    assert.ok(qImp.selected.some((s) => s.key === "orders/orders-read"));
    assert.ok(!qImp.selected.some((s) => s.key === "fixturemod/fixture-only"), "unrelated write must not invalidate fixture-only test");

    // 3e. Permission change selects permission test; fixture-only edit selects fixturemod only.
    const permRes = buildResourceSnapshot({ formatEvidence: baseEvidence, config: { "app.json": '{"retries":3}' }, permissions: { acl: ["read", "write"] }, queries: [{ database: "main", collection: "orders", name: "pending", matchCount: 0, absenceCheck: true }] });
    const permImp = computeResourceImpact({ baselineResources: baseRes, candidateResources: permRes, inventory: inv, candidateGraph: graph });
    assert.ok(permImp.selected.some((s) => s.key === "acl/permissions-check"));
    const fixImp = computeResourceImpact({ diff: { changes: [{ kind: "modified", path: "app-modules/fixturemod/documents/sample.json" }] }, baselineResources: baseRes, candidateResources: baseRes, inventory: inv, candidateGraph: graph });
    assert.deepEqual(fixImp.selected.map((s) => s.key), ["fixturemod/fixture-only"]);

    // 3f. Secret and personal-data sentinels NEVER appear in output; sensitive inputs marked volatile.
    const SECRET_SENTINEL = "SUPER_SECRET_TOKEN_XYZ_987654";
    const PII_SENTINEL = "alice.private.pii@example.invalid";
    const secretRes = buildResourceSnapshot({
        formatEvidence: baseEvidence,
        env: { API_SECRET_TOKEN: SECRET_SENTINEL, USER_EMAIL: PII_SENTINEL },
        inaccessible: ["restricted-store"],
    });
    const secretJson = JSON.stringify(secretRes);
    assert.ok(!secretJson.includes(SECRET_SENTINEL), "secret sentinel must never appear in serialized diagnostics");
    assert.ok(!secretJson.includes(PII_SENTINEL), "PII sentinel must never appear in serialized diagnostics");
    assert.equal(secretRes.resources["env:API_SECRET_TOKEN"].volatile, true);
    const secImp = computeResourceImpact({ baselineResources: baseRes, candidateResources: secretRes, inventory: inv, candidateGraph: graph });
    assert.equal(secImp.mode, "full");
    assert.ok(secImp.fallbacks.some((f) => f.code === "volatile-resource"));
    assert.ok(secImp.fallbacks.some((f) => f.code === "inaccessible-data"));

    // 3g. Two versions never have one fingerprint. A version or a value without an exact text is volatile and is not quoted.
    const version = (versionId) => buildResourceSnapshot({ formatEvidence: baseEvidence, queries: [{ database: "main", collection: "orders", name: "all", matchCount: 2, versionId }] });
    const compare = (a, b) => computeResourceImpact({ baselineResources: a, candidateResources: b, inventory: inv, candidateGraph: graph });
    const exact = ["v1", "0", "7", "100", "\ud800", "\ud801", 0, 7, 100, 7n, 100n, new Date(100), new Date(200), new Date(100).toISOString()];
    const prints = exact.map((id) => Object.values(version(id).resources).find((r) => r.kind === "query"));
    assert.deepEqual([new Set(prints.map((r) => r.fingerprint)).size, prints.filter((r) => r.volatile).length], [exact.length, 0]);
    const dates = compare(version(new Date(100)), version(new Date(200)));
    assert.deepEqual([dates.mode, dates.selected.some((s) => s.key === "orders/orders-read")], ["bounded", true]);
    for (const id of [undefined, null, "", false, true, NaN, 2 ** 53, { revision: SECRET_SENTINEL }, [1], new Date(NaN), Symbol("a"), () => 1, Object("v1")]) {
        assert.deepEqual(compare(version(id), version(id)).fallbacks.map((f) => f.code), ["volatile-resource"]);
        assert.ok(!JSON.stringify(version(id)).includes(SECRET_SENTINEL));
    }
    const pairs = [[new Date(100), { Date: 100 }], [new Map([[1, 2]]), { Map: [[1, 2]] }], [undefined, null], [new Error("a"), new Error("b")], [[() => 1], [() => 2]]];
    for (const [a, b] of pairs)
        for (const input of ["permissions", "config", "env", "fixtures"])
            assert.notEqual(compare(...[a, b].map((x) => buildResourceSnapshot({ formatEvidence: baseEvidence, [input]: { x } }))).mode, "empty", input);

    process.stdout.write("test-selftest-resources-plan OK\n");
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}
