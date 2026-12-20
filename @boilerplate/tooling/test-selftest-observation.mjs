#!/usr/bin/env node
// @DOC Offline test of the readers of a selftest observation: finality, missing proof, the code tables of the guide, and the fingerprint that an observation gives a collection.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { observedCollections } from "../../@database-modules/database/include/observedCollections.mjs";
import { collectLive, contractOf } from "./format-evidence.mjs";
import { GAPS, isInstrumentationComplete, missingProof, OBSERVATION_SCHEMA, readObservations, TAINTS, UNOBSERVED } from "./selftest-observation.mjs";
import { buildResourceSnapshot } from "./selftest-resources.mjs";

const RUN = { schema: OBSERVATION_SCHEMA, line: "run", id: "r", application: "AppOne", thread: "worker", attempt: { process: "p", run: 1 } };
const record = (id, key, more = {}) => ({
    line: "observation",
    id: "r/" + id,
    key,
    source: "x-modules/" + key.replace("/", "/selftest@worker/") + ".mjs",
    status: "complete",
    process: { earlier: 0, during: 0 },
    edges: [],
    fixtures: [],
    resources: [],
    reads: [],
    writes: [],
    gaps: [],
    taints: [],
    unobserved: [...UNOBSERVED],
    ...more,
});
const edge = (target, sites = ["unknown"], more = {}) => ({ kind: "run", target, count: 1, sites, ...more });
const end = (records, unattributed = 0) => ({ line: "end", id: "r", records, unattributed });
const nobodys = (more = {}) => ({
    line: "unattributed",
    code: "unattributed-calls",
    kind: "run",
    target: "unknown",
    count: 2,
    sites: ["unknown"],
    tests: [{ id: "r/1", count: 2 }],
    ...more,
});
const text = (...lines) => lines.map((line) => (typeof line === "string" ? line : JSON.stringify(line)) + "\n").join("");
const final = (...records) => {
    const stream = readObservations(text(RUN, ...records, end(records.length)));
    assert.equal(stream.final, true, stream.reason);
    return stream.records;
};

function finality() {
    const one = record(1, "m/a");
    const [read] = final(one);
    assert.deepEqual([read.thread, read.application, isInstrumentationComplete(read), isInstrumentationComplete({ ...read })], ["worker", "AppOne", true, false]);

    const whole = text(RUN, one, end(1));
    for (const [stream, code] of [
        ["", "incomplete-stream"],
        [text(RUN, one), "incomplete-stream"],
        [whole.slice(0, -1), "incomplete-stream"],
        [whole.slice(0, -12), "incomplete-stream"],
        [whole + text(record(2, "m/b")), "invalid-stream"], // an amendment
        [whole + "{", "invalid-stream"],
        [text(RUN, one, end(2)), "invalid-stream"],
        [text(RUN, one, one, end(2)), "invalid-stream"],
        [text({ ...RUN, schema: "selftest-observation/v2" }, one, end(1)), "invalid-stream"],
        [text(RUN, record(1, "m/a", { gaps: [{ code: "cross-thread", count: 1 }] }), end(1)), "invalid-stream"], // the status says complete
        [text(RUN, record(1, "m/a", { status: "partial", gaps: [{ code: "new-gap", count: 1 }] }), end(1)), "invalid-stream"],
        [text(RUN, record(1, "m/a", { status: "tainted", taints: [{ code: "invalid-stream", count: 1 }] }), end(1)), "invalid-stream"],
        [text(RUN, record(1, "m/a", { unobserved: ["clock"] }), end(1)), "invalid-stream"],
        [text(RUN, "not JSON", end(1)), "invalid-stream"],
        [text(RUN, one, nobodys(), end(1)), "invalid-stream"], // the end line does not count the call
        [text(RUN, one, { ...end(1), unattributed: undefined }), "invalid-stream"],
        [text(RUN, one, nobodys({ code: "new-gap" }), end(1, 1)), "invalid-stream"],
        [text(RUN, one, nobodys({ count: 0 }), end(1, 1)), "invalid-stream"],
        [text(RUN, one, nobodys({ tests: [{ id: "r/2", count: 1 }] }), end(1, 1)), "invalid-stream"],
        [text(RUN, nobodys({ tests: [] }), one, end(1, 1)), "invalid-stream"], // records come first
    ]) {
        const { final: isFinal, reason, records } = readObservations(stream);
        assert.deepEqual([isFinal, reason.split(":")[0]], [false, code], stream);
        for (const entry of records) assert.deepEqual([entry.status, entry.taints.at(-1).code, isInstrumentationComplete(entry)], ["tainted", code, false]);
        for (const entry of records) assert.ok(missingProof(entry, [...UNOBSERVED, "taint", code]).includes("taint:" + code));
    }
    const { final: isFinal, records, unattributed } = readObservations(text(RUN, one, nobodys({ thread: "admin" }), end(1, 1)));
    assert.deepEqual([isFinal, records.length, unattributed.length], [true, 1, 1]);
    assert.deepEqual([unattributed[0].thread, unattributed[0].calledThread, unattributed[0].tests], ["worker", "admin", [{ id: "r/1", count: 2 }]]);
    // Each code of the writer has a status: a gap never reads as complete, and a taint wins over a gap.
    for (const code of Object.keys(GAPS)) assert.equal(isInstrumentationComplete(final(record(1, "m/a", { status: "partial", gaps: [{ code, count: 1 }] }))[0]), false);
    for (const code of Object.keys(TAINTS).filter((name) => !/-stream$/.test(name)))
        assert.equal(final(record(1, "m/a", { status: "tainted", gaps: [{ code: "cross-thread", count: 1 }], taints: [{ code, count: 1 }] }))[0].status, "tainted");
}

function proof() {
    assert.deepEqual(missingProof(null, UNOBSERVED), ["observation"]);
    assert.ok(missingProof(record(1, "m/a"), UNOBSERVED).includes("observation"), "a record that this reader did not read proves nothing");
    const version = { source: "x-modules/m/selftest@worker/a.mjs", sourceSha256: "0".repeat(64), format: "sha256:1" };
    const [rich] = final(
        record(1, "m/a", {
            edges: [edge("unresolved:1", ["unknown"], { kind: "exports" })],
            fixtures: [{ id: "tracked:d/c#1", origin: { test: "m/a", ordinal: 1 }, version, content: "unversioned" }],
            resources: [
                { resource: "format:d/c", fingerprint: "sha256:1" },
                { resource: "scratch:1", fingerprint: null, unavailable: "unregistered" },
            ],
            reads: [
                { resource: "format:d/c", operation: "find", membership: { present: ["tracked:d/c#1"], absent: [], untracked: 2 }, count: 1 },
                { resource: "scratch:1", operation: "findOne", membership: { present: [], untracked: 0, absent: null, unavailable: "not-consumed" }, count: 1 },
                { resource: "format:d/other", operation: "countDocuments", membership: { present: [], untracked: 0, absent: [] }, count: 1 },
            ],
        }),
    );
    const open = ["absent-target:exports:unresolved:1", "fixture-content:tracked:d/c#1", "membership:scratch:1", "untracked-rows:format:d/c", "version:scratch:1"];
    assert.deepEqual(missingProof(rich, UNOBSERVED), open);
    assert.deepEqual(missingProof(rich, [...UNOBSERVED, "fixture-content", "untracked-rows:format:d/c", "version:scratch:1"]), [
        "absent-target:exports:unresolved:1",
        "membership:scratch:1",
    ]);
    assert.deepEqual(missingProof(rich, [...UNOBSERVED, ...open]), []);
}

// The guide defines each code with its effect, and each class.
function guide() {
    const text = fs.readFileSync(new URL("../documentation/selftest-observation.md", import.meta.url), "utf8");
    const rows = text.split("\n").map((line) => line.split("|").map((cell) => cell.trim()));
    const row = (code, status) => rows.some((cells) => cells[1] === "`" + code + "`" && cells.at(-2) === "`" + status + "`");
    for (const code of Object.keys(GAPS)) assert.ok(row(code, "partial"), "the guide does not define the gap " + code);
    for (const code of Object.keys(TAINTS)) assert.ok(row(code, "tainted"), "the guide does not define the taint " + code);
    const classes = text.slice(text.indexOf("## Inputs that no seam sees"), text.indexOf("## Attribution"));
    for (const name of UNOBSERVED) assert.ok(classes.includes("`" + name + "`"), "the guide does not define the class " + name);
}

// The fingerprint that an observation writes for a collection is the one that a resource snapshot of the same deployment has.
async function fingerprints() {
    const format = { name: { type: "String", mandatory: true }, tags: { type: "Array", validate: (value) => value.length < 9 } };
    const indexes = [
        { name: "_id_", key: { _id: 1 } },
        { name: "tags_1", key: { tags: 1 } },
        { name: "name_1", key: { name: 1 }, unique: true, v: 2 },
    ];
    const flags = { rawjson: true };
    const flagsOf = (values) => (name) => (name === undefined ? { list: () => values } : { get: () => values[name] });
    const Collection = (values) =>
        Object.assign(() => ({ indexes: async () => indexes, estimatedDocumentCount: async () => 1, find: () => ({ toArray: async () => [] }) }), {
            flags: flagsOf(values),
            format: () => format,
            pattern: { name: "basedata" },
        });
    const list = { collections: Collection({}), fixtures: Collection(flags), ledger_1: Collection({ contextual_instance: true, contextual_template: "ledger" }) };
    const database = Object.assign(() => ({ collections: () => Object.keys(list), collection: (name) => list[name] }), { databases: () => ["d"] });
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
    globalThis.ß = { CWD: root, DEFAULT_DATABASE: "d", database, db: { restrictions: () => ["d.hidden"] }, context: { runAsSystem: (fn) => fn() } };
    ß.basedata = () => ({ collection: () => ({ exists: () => false }) });
    const evidence = JSON.parse(JSON.stringify(await collectLive(ß, contractOf)));
    const { resources } = buildResourceSnapshot({ formatEvidence: evidence });
    assert.match(resources["format:d/fixtures"].fingerprint, /^sha256:/);
    assert.deepEqual(await observedCollections.version("d", "fixtures"), { fingerprint: resources["format:d/fixtures"].fingerprint });
    assert.deepEqual(await observedCollections.version("d", "hidden"), { fingerprint: null, unavailable: "restricted" });
    assert.deepEqual(observedCollections.names(), ["d/collections", "d/fixtures", "d/hidden"]);
    assert.deepEqual([observedCollections.template("d", "ledger_1"), observedCollections.template("d", "nothing")], ["ledger", null]);
}

for (const part of [guide, finality, proof, fingerprints]) await part();
console.log("test-selftest-observation OK");
