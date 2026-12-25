#!/usr/bin/env node
// @DOC Offline regression of module-content.mjs, module-results.mjs and module-scope.mjs on a small source tree: which change makes which stored result invalid, and what a drive may record.
//
// Usage: node @boilerplate/tooling/test-module-results.mjs <empty scratch dir>
// Prints `module-results checks passed` on success. Driven by selftest-cli/selftest@worker/module-results-offline.mjs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { invalid, readRecords, recordsOf, scopeOf } from "./module-results.mjs";

const scratch = process.argv[2];
if (!scratch) throw new Error("usage: test-module-results.mjs <empty scratch dir>");
const TOOL = path.join(import.meta.dirname, "module-content.mjs");
const D = "@database-modules/";
const A = "app-modules/";
const reach = (name) => "export default function () {\n    this.ingress(ß.module" + name + ");\n}\n";
// database <- database-view <- company <- invoice; report uses the service factory ß.database; billing's test reaches database.
const TREE = {
    ".gitignore": "/runtime/\n/app-modules/company/version\n/app-modules/company/build/*.log\n",
    "@boilerplate/thread.mjs": "export {};\n",
    "@boilerplate/node-version": "22\n",
    "@boilerplate/core/kernel.mjs": "export {};\n",
    "@boilerplate/documentation/guide.md": "text\n",
    "@boilerplate-loaders/run/module.mjs": "export default function () {}\n",
    "@boilerplate-loaders/run/selftest@worker/own.mjs": "export default function () {}\n",
    [D + "database/module.mjs"]: "export default function () {}\n",
    [D + "database/ß.database.mjs"]: "export default function () {}\n",
    [D + "database-view/module.mjs"]: reach(".database"),
    [D + "database-view/selftest@worker/rows.mjs"]: "export default function () {}\n",
    [A + "company/module.mjs"]: reach('["database-view"]'),
    [A + "invoice/module.mjs"]: reach(".company"),
    [A + "report/run/list.mjs"]: "export default () => ß.database();\n",
    [A + "billing/module.mjs"]: "export default function () {}\n",
    [A + "billing/selftest@worker/stored.mjs"]: "export default function () {\n    this.ingress.ontest.extra(ß.module.database);\n}\n",
};
let count = 0;
function tree(changes = {}) {
    const root = path.join(scratch, "tree-" + ++count);
    for (const [file, text] of Object.entries({ ...TREE, ...changes })) {
        if (text === null) continue;
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        fs.writeFileSync(path.join(root, file), text);
    }
    return JSON.parse(execFileSync(process.execPath, [TOOL, root], { encoding: "utf8" }));
}
const edit = (file) => tree({ [file]: (TREE[file] ?? "") + "\n" });

const base = tree();
assert.deepEqual(tree(), base, "the same files give the same content, wherever the tree is");
assert.deepEqual(base.modules[A + "report"].dependencies, [D + "database"], "a service factory is a dependency");
assert.deepEqual(base.modules[A + "billing"], { ...base.modules[A + "billing"], dependencies: [], testDependencies: [D + "database"] });

const KEY = {
    [D + "database-view"]: "database-view/rows",
    [A + "company"]: "company/one",
    [A + "invoice"]: "invoice/one",
    [A + "report"]: "report/one",
    [A + "billing"]: "billing/stored",
};
const required = Object.fromEntries(Object.entries(KEY).map(([module, key]) => [module, { [key]: ["worker"] }]));
const pass = Object.values(KEY).map((test) => ({ test, ms: 5, thread: "worker" }));
const drive = (entries, more = {}) => recordsOf({ content: base, mode: "development", entries, required, verifiedAt: "2026-12-16T00:00:00.000Z", ...more });
const { records } = drive(pass);
assert.deepEqual(Object.keys(records).sort(), Object.keys(KEY).sort());
const stale = (content, mode = "development") =>
    Object.keys(KEY).filter((module) => invalid({ record: records[module], content, module, mode, required: required[module] }).length > 0);

// What each change makes invalid, and what it puts under check.
const CASES = [
    ["nothing", base, [], []],
    [
        "the code of database",
        edit(D + "database/module.mjs"),
        [D + "database-view", A + "report", A + "billing"],
        [D + "database", D + "database-view", A + "billing", A + "report"],
    ],
    ["the tests of database-view", edit(D + "database-view/selftest@worker/rows.mjs"), [D + "database-view"], [D + "database-view"]],
    ["the code of invoice", edit(A + "invoice/module.mjs"), [A + "invoice"], [A + "invoice"]],
    ["documentation", tree({ [A + "company/module.md"]: "text\n", "@boilerplate/documentation/guide.md": "more\n" }), [], []],
    ["a stored result", tree({ [A + "company/testresults.json"]: "{}" }), [], []],
    ["ignored build output", tree({ [A + "company/version"]: "1\n", [A + "company/build/x.log"]: "x\n" }), [], []],
    ["a file beside ignored output", tree({ [A + "company/build/x.txt"]: "x\n" }), [A + "company", A + "invoice"], [A + "company", A + "invoice"]],
    ["the core", edit("@boilerplate/core/kernel.mjs"), Object.keys(KEY), []],
    ["a loader", edit("@boilerplate-loaders/run/module.mjs"), Object.keys(KEY), ["@boilerplate-loaders/run"]],
    ["the tests of a loader", edit("@boilerplate-loaders/run/selftest@worker/own.mjs"), [], ["@boilerplate-loaders/run"]],
    ["a new module", tree({ [A + "fresh/module.mjs"]: "export default function () {}\n" }), [], [A + "fresh"]],
];
for (const [what, content, invalidated, scope] of CASES) {
    assert.deepEqual(stale(content).sort(), [...invalidated].sort(), what + ": invalid results");
    assert.deepEqual(Object.keys(scopeOf(base, content)).sort(), [...scope].sort(), what + ": modules under check");
}
const gone = tree({ [A + "company/module.mjs"]: null });
assert.deepEqual(Object.keys(scopeOf(base, gone)), [A + "invoice"], "a deleted module puts its dependents under check");
assert.deepEqual(stale(base, "production").sort(), Object.keys(KEY).sort(), "the other run mode");

// Another application can register one more test of the same module.
const more = invalid({
    record: records[A + "company"],
    content: base,
    module: A + "company",
    mode: "development",
    required: { "company/one": ["worker"], "company/two": ["worker"] },
});
assert.deepEqual(more, ["no stored pass for company/two on worker"]);
// It can also have the test on fewer threads: a pass on worker is none on admin.
const onTwo = (record) => invalid({ record, content: base, module: A + "company", mode: "development", required: { "company/one": ["admin", "worker"] } });
assert.deepEqual(onTwo(records[A + "company"]), ["no stored pass for company/one on admin"]);

// What the outcomes of one test on its two threads make of the module. Only a skip that the test itself returned is no
// failure, and never a pass; each other missing outcome fails the module, whatever the other thread says.
const OUTCOMES = {
    pass: { ms: 1 },
    fail: { error: "no" },
    own: { skipped: true, selfSkipped: true, reason: "real data present" },
    reasonless: { skipped: true, selfSkipped: true },
    blank: { skipped: true, selfSkipped: true, reason: "  " },
    unmarked: { skipped: true, selfSkipped: "true", reason: "real data present" },
    deadline: { skipped: true, reason: "not run: company/zero exceeded its 5ms deadline earlier in this group" },
    orphan: { skipped: true, reason: "not run: exclusive orphan company/zero still running (timed out 1s ago)" },
    cancelled: { skipped: true, reason: "not run: run cancelled (--cancel)" },
    missing: null,
};
const two = { ...required, [A + "company"]: { "company/one": ["admin", "worker"] } };
const others = pass.filter((e) => e.test !== "company/one");
const verdict = (admin, worker, options) => {
    const rows = Object.entries({ admin, worker }).flatMap(([thread, name]) => (OUTCOMES[name] ? [{ test: "company/one", thread, ...OUTCOMES[name] }] : []));
    const set = drive([...others, ...rows], { required: two, ...options });
    const held = ["records", "failed", "skipped"].filter((map) => Object.hasOwn(set[map], A + "company"));
    assert.equal(held.length, 1, "a module is in one map: " + held.join(", "));
    if (!options) assert.equal(Object.keys(set.records).length, held[0] === "records" ? pass.length : others.length, "another module keeps its record");
    return [held[0], set[held[0]][A + "company"]];
};
for (const admin of Object.keys(OUTCOMES))
    for (const worker of Object.keys(OUTCOMES)) {
        const names = [admin, worker];
        const [map, text] = verdict(admin, worker);
        const expected = names.every((n) => n === "pass") ? "records" : names.every((n) => n === "pass" || n === "own") ? "skipped" : "failed";
        assert.equal(map, expected, admin + " on admin, " + worker + " on worker: " + JSON.stringify(text));
        if (!names.includes("fail")) continue;
        assert.match(text, /^failed: company\/one(; did not run: |$)/, "a failure is named before any skip");
        assert.equal(text.includes("did not run"), !names.every((n) => ["fail", "pass", "own"].includes(n)), "a failure hides no missing result: " + text);
    }
assert.deepEqual(verdict("pass", "pass")[1].tests, { "company/one": { result: "pass", threads: ["admin", "worker"], ms: 2 } });
assert.deepEqual(onTwo(verdict("pass", "pass")[1]), []);
assert.equal(verdict("own", "pass")[1], "skipped itself: company/one on admin (real data present)");
assert.equal(verdict("fail", "missing")[1], "failed: company/one; did not run: company/one on worker");
assert.equal(verdict("own", "missing")[1], "did not run: company/one on worker");
assert.match(verdict("pass", "deadline")[1], /^did not run: company\/one on worker \(not run: company\/zero exceeded /);
assert.equal(verdict("own", "own", { mode: null })[0], "failed", "an unknown mode is no skip");
assert.deepEqual(drive(pass, { mode: null }).records, {});

// One key that is a plain test on one thread and a tree-wide guard on the other: each of the two needs its result.
for (const [plain, guard] of [
    ["admin", "worker"],
    ["worker", "admin"],
]) {
    const split = { required: { [A + "company"]: { "company/one": [plain] } }, guards: { [A + "company"]: { "company/one": [guard] } } };
    for (const [there, lost] of [
        [plain, guard],
        [guard, plain],
    ])
        assert.deepEqual(drive([{ test: "company/one", thread: there, ms: 1 }], split).failed, { [A + "company"]: "did not run: company/one on " + lost });
    assert.deepEqual(
        drive(
            [plain, guard].map((thread) => ({ test: "company/one", thread, ms: 1 })),
            split,
        ).failed,
        {},
    );
}

assert.deepEqual(readRecords(JSON.stringify(drive(pass))).records, records);

// module-scope.mjs names for each tree the identity that a record of the same content carries, and the hooks with their signatures.
const HOOKS = {
    [D + "database/run/load.mjs"]: "export default async () => await ß.hooks.loaded({ row: 1, by: 2 }, 3);\n",
    [A + "company/hooks@worker/loaded.company.mjs"]: "export default async function ({ row }) {\n    return { row };\n}\n",
};
const scopeIn = (changes) => {
    const content = tree({ ...HOOKS, ...changes });
    return {
        content,
        ...JSON.parse(execFileSync(process.execPath, [path.join(import.meta.dirname, "module-scope.mjs"), path.join(scratch, "tree-" + count)], { encoding: "utf8" })),
    };
};
const scope = scopeIn({});
assert.deepEqual(scope.declarations, [{ module: D + "database", hook: "loaded", signature: "({ by, row }, …)" }]);
assert.deepEqual(scope.subscribers, [{ module: A + "company", hook: "loaded", parameters: "({ row })" }]);
assert.deepEqual(
    scope.dependencies.filter((d) => d.dependsOn === D + "database").map((d) => d.module),
    [D + "database-view", A + "billing", A + "report"],
);
const identity = (read, module) => read.contents.find((c) => c.module === module).identity;
assert.equal(identity(scope, A + "invoice"), recordsOf({ content: scope.content, mode: "development", entries: pass, required, verifiedAt: "" }).records[A + "invoice"].content);
const renamed = scopeIn({ [D + "database/run/load.mjs"]: "export default async () => await ß.hooks.loaded({ row: 1, at: 2 }, 3);\n" });
assert.equal(renamed.declarations[0].signature, "({ at, row }, …)", "another key is another signature");
assert.notEqual(identity(renamed, D + "database-view"), identity(scope, D + "database-view"), "the code of a dependency is part of the identity");
assert.equal(identity(renamed, A + "invoice"), identity(scope, A + "invoice"), "an indirect dependency is not");
assert.throws(() => scopeIn({ [A + "company/module.mjs"]: "this is no code\n" }), /Command failed/);
for (const damaged of ["", "{", "[]", "null", '{"schema":"other","records":{}}', '{"schema":"module-testresults-set/v1","records":[]}'])
    assert.deepEqual(readRecords(damaged).records, {}, "damaged: " + damaged);
for (const record of [null, {}, { ...records[A + "company"], tests: null }, { ...records[A + "company"], module: A + "invoice" }])
    assert.equal(invalid({ record, content: base, module: A + "company", mode: "development", required: required[A + "company"] }).length, 1);
console.log("module-results checks passed (" + CASES.length + " changes)");
