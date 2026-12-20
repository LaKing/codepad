// @DOC Offline fixtures of the database-format plan without a source tree: field classes and verdicts, a collection without a live row, the live projection over restricted namespaces, function-text hashing and the evidence transport limits.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadParser } from "./import-specifiers.mjs";
import { formatRollout } from "./contract-format.mjs";
import { collectLive, contractOf, evalText, parseFormats } from "./format-evidence.mjs";
import { createEvaluator } from "./format-static.mjs";
import { classify, formalContract, planFormats } from "./format-plan.mjs";

if (loadParser() === null && !process.execArgv.includes("--expose-internals")) {
    const child = spawnSync(process.execPath, ["--expose-internals", ...process.argv.slice(1)], { stdio: "inherit" });
    process.exit(child.status ?? 1);
}
const TOOLING = path.dirname(fileURLToPath(import.meta.url));
fs.mkdirSync(path.resolve("runtime/temporary"), { recursive: true });
const scratch = fs.mkdtempSync(path.resolve("runtime/temporary/format-plan-test-"));
let ran = 0;
const check = (fact, ok, detail) => {
    assert.ok(ok, fact + (detail === undefined ? "" : ": " + JSON.stringify(detail).slice(0, 600)));
    ran++;
};
const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");
const row = (collection, format, count, extra = {}) => ({
    database: "app",
    collection,
    pattern: "basedata",
    source: "program",
    template: null,
    rawjson: false,
    contract: contractOf(format),
    indexes: [],
    count,
    ...extra,
});
const live = (count = 3) => ({ version: 1, defaultDatabase: "app", failures: [], collections: [row("f1", { code: { type: "String" } }, count)] });
// A changed program definition per key, as format-sources.mjs answers it.
const changed = (key, value) => ({
    definitions: [{ pattern: "basedata", key, state: "changed", via: "fx-modules/alpha/basedata/" + key + ".mjs", value: () => value }],
    seeds: [],
    composition: [],
});
const plan = (value, evidence = live(), more = {}) =>
    planFormats({ sources: changed("f1", value), evidence, dbThreads: ["admin", "mcp", "worker"], restarted: ["worker"], ...more });
const entry = (p, id = "db:app/f1") => p.collections.find((c) => c.id === id);

try {
    // Classes and verdicts over a literal program definition.
    let p = plan({ format: { code: { type: "String" }, note: { type: "String" } } });
    const none = { contracts: [], unattributed: [], includes: [], refusals: [], reasons: [], rows: [], waves: [], edges: [], groups: [], clients: [] };
    const lines = formatRollout({ ...none, action: "coordinated", formats: p });
    check("added optional: coordinated over the database threads", entry(p).verdict === "coordinated" && JSON.stringify(p.groups[0].threads) === '["admin","mcp","worker"]');
    for (const want of [
        "field note: added optional (compatible)",
        "records at plan time (estimate) 3",
        "threads admin, mcp, worker (unchanged source: admin, mcp)",
        "moment definition-spread:",
        "moment code-restart:",
        "contract include admin: reads and writes db:app/f1 (unchanged source)",
    ])
        check(
            "output line " + want,
            lines.some((l) => l.includes(want)),
            lines,
        );
    p = plan({ format: { code: { type: "String" }, note: { type: "String" } } }, live(), { dbThreads: null });
    check("unknown database threads: unproven", entry(p).verdict === "unproven");
    const writer = { database: null, collection: "f1", side: "writer", style: "replace", file: "fx-modules/delta/run/other.mjs", line: 3 };
    p = plan({ format: { code: { type: "String" }, note: { type: "String" } } }, live(), { dbSites: [writer] });
    check("an unchanged replace-style writer while a field is added: unproven", /writer fx-modules\/delta\/run\/other\.mjs:3 \(replace style\)/.test(p.unproven.join()));
    p = plan({ format: { code: { type: "Number" } } }, live(0));
    check(
        "count 0: the blocking class is downgraded and coordinated, never waves",
        entry(p).verdict === "coordinated" && entry(p).classes[0].downgraded === true && p.refusals.length === 0,
        entry(p),
    );
    check("rawjson addition: waves", entry(plan({ format: { code: { type: "String" }, note: { type: "String" } }, flags: { rawjson: true } })).verdict === "waves");
    check("default change: waves", entry(plan({ format: { code: { type: "String", default: "x" } } })).verdict === "waves");
    for (const [label, format, cls] of [
        ["type change", { code: { type: "Number" } }, 'type change "String" -> "Number"'],
        ["new mandatory", { code: { type: "String", mandatory: true } }, "new mandatory"],
        ["validation added", { code: { type: "String", validators: "validateMinimumTwoCharacters" } }, "validation added or changed"],
        ["new unique", { code: { type: "String", unique: true } }, "new unique"],
        ["rename", { label: { type: "String" } }, "rename (removed code, added)"],
        ["reference target", { code: { type: "String", source: { db: "app", col: "x" } } }, "reference target change"],
    ])
        check(
            label + " blocks",
            plan({ format }).refusals.some((r) => r.includes(": " + cls + " ")),
            label,
        );

    // A seeded reference definition: its sources are the `selections` rows, else the legacy `selection`.
    const seeded = (field) =>
        formalContract({ pattern: "basedata", "pattern:basedata": { datafields: [{ fieldname: "r", fieldtype: "reference", "fieldtype:reference": { field } }] } });
    const x = { database: "app", collection: "x" };
    const moved = classify(seeded({ selection: x }), seeded({ selections: [{ ...x, icon: "mdi-a" }], selection: { database: "app", collection: "y" } }), false);
    check("selection -> selections with the same target: no change", moved.length === 0, moved);
    check("an empty selections falls back to selection", classify(seeded({ selection: x }), seeded({ selections: [], selection: x }), false).length === 0);
    const retarget = classify(seeded({ selection: x }), seeded({ selections: [{ database: "app", collection: "y" }] }), false);
    check(
        "selections with another target blocks",
        retarget.some((c) => c.cls === "reference target change" && c.kind === "blocking"),
        retarget,
    );

    // I2: a candidate collection without a live row is unknown, never new with 0 records and downgraded.
    p = planFormats({
        sources: changed("ghost", { format: { name: { type: "String", mandatory: true } } }),
        evidence: live(),
        dbThreads: ["admin", "mcp", "worker"],
        restarted: ["worker"],
    });
    const ghost = entry(p, "db:app/ghost");
    check(
        "I2 no live row: unproven with the reason, no downgrade, no group",
        ghost.verdict === "unproven" &&
            ghost.count === null &&
            /no live row for app\.ghost/.test(ghost.reason) &&
            !ghost.classes.some((k) => k.downgraded) &&
            p.groups.length === 0,
        ghost,
    );

    // I2: the live projection reads restricted namespaces, which ß.database() never publishes, from their basedata collection.
    const coll = (format) =>
        Object.assign(() => ({ indexes: async () => [{ name: "_id_" }, { name: "n_1", key: { n: 1 }, unique: true }], estimatedDocumentCount: async () => 4 }), {
            flags: () => ({ list: () => ({}) }),
            format: () => format,
            pattern: { name: "basedata" },
        });
    const meta = () => ({ find: () => ({ toArray: async () => [] }) });
    const fake = {
        DEFAULT_DATABASE: "app",
        context: { runAsSystem: (fn) => fn() },
        database: Object.assign(
            (db) => ({ collections: () => (db === "app" ? ["things"] : []), collection: (c) => (c === "collections" ? meta : coll({ a: { type: "String" } })) }),
            {
                databases: () => ["app"],
            },
        ),
        db: { restrictions: () => ["system.secret_things", "system.share_journal"] },
        basedata: () => ({ collection: (c) => (c === "share_journal" ? { define() {}, exists: () => false } : coll({ token: { type: "String", mandatory: true } })) }),
    };
    const ev = await collectLive(fake, contractOf);
    const secret = ev.collections.find((r) => r.collection === "secret_things");
    check(
        "I2 collectLive: a restricted namespace has a live row; I6 a raw one without a definition is skipped, not a failure",
        secret?.database === "system" &&
            secret.restricted === true &&
            secret.contract.token.mandatory === true &&
            secret.count === 4 &&
            ev.collections.length === 2 &&
            ev.failures.length === 0,
        ev,
    );
    // The host runs the text through cli.sh eval; here it runs as a scratch module, so no compile primitive is needed.
    fs.writeFileSync(path.join(scratch, "eval.mjs"), "export default (ß) => " + evalText() + ";\n");
    const viaEval = parseFormats(await (await import(pathToFileURL(path.join(scratch, "eval.mjs")).href)).default(fake));
    check("I2 the eval text is self-contained and gives the same evidence", JSON.stringify(viaEval.evidence) === JSON.stringify(ev), viaEval.reason);

    // P8: one normalisation of function text on both sides; a method shorthand hashes as Function#toString.
    const liveFn = { validate({ value }) {
        return value;
    } }.validate; // prettier-ignore
    fs.mkdirSync(path.join(scratch, "m"), { recursive: true });
    fs.writeFileSync(path.join(scratch, "m/m.mjs"), "export default function () {\n    return { format: { a: { validate({ value }) {\n        return value;\n    } } } };\n}\n");
    const statics = createEvaluator({ root: scratch, parser: loadParser(), index: { wired: new Map(), folderFiles: new Map() } }).evaluateExport("m/m.mjs");
    check(
        "P8 method shorthand: static hash equals the live hash",
        JSON.stringify(contractOf(statics.format)) === JSON.stringify(contractOf({ a: { validate: liveFn } })),
        contractOf(statics.format),
    );
    const ws = (text) => JSON.stringify(contractOf({ a: { validate: { $source: text } } }));
    check("P8 white space does not change the hash", ws("f( a )  {\n return 1; }") === ws("f( a ) { return 1; }"));
    check("evidence: a registry answer is no evidence", parseFormats('{"dev":true,"threads":{}}').evidence === null && parseFormats("unavailable x").reason === "x");

    // I4: the transport. The projection travels base64-encoded inside one remote command (ssh joins it into one sh -c
    // argument, at most 131072 bytes on Linux) and then as one cli.sh eval argument; the answer is one line of any size.
    const projection = Buffer.from(evalText() + "\n").toString("base64");
    check("I4 the projection argument stays far below the 128 KiB argument limit", projection.length < 65536, projection.length);
    const project = path.join(scratch, "project");
    fs.mkdirSync(path.join(project, "@boilerplate/tooling"), { recursive: true });
    const size = 8 << 20;
    fs.writeFileSync(
        path.join(project, "@boilerplate/tooling/cli.sh"),
        'printf \'%s\' "$2" | sha256sum | cut -c1-64 > got-sha.txt\nprintf \'{"x":"\'\nhead -c ' + size + " /dev/zero | tr '\\0' a\nprintf '\"}\\n'\n",
    );
    const fns = spawnSync("bash", ["-c", 'source "$1" && declare -f bp_format_evidence', "-", path.join(TOOLING, "quick-plan.sh")], { encoding: "utf8" }).stdout;
    const remote = spawnSync("bash", ["-c", "bash -s -- " + project + " " + projection], {
        input: "set -uo pipefail\n" + fns + 'bp_format_evidence "$@"\n',
        encoding: "utf8",
        maxBuffer: 1 << 26,
    });
    check("I4 an 8 MiB answer line arrives whole", remote.status === 0 && remote.stdout.length === size + 9 && remote.stdout.startsWith('{"x":"a'), [
        remote.status,
        remote.stdout.length,
        remote.stderr,
    ]);
    // The command substitution that decodes it drops the trailing newline that --print-eval prints.
    check("I4 cli.sh eval explicitly returns the projection", fs.readFileSync(path.join(project, "got-sha.txt"), "utf8").trim() === sha256("return await " + evalText()));
} finally {
    fs.rmSync(scratch, { recursive: true, force: true });
}
process.stdout.write("format plan: " + ran + " checks passed\n");
