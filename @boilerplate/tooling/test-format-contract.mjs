// @DOC Offline fixtures of the database-format contract over source trees: definition closures (imported, wired, ingress, parameterised, hook-built, open and composition builders, unrelated changes), seeds, the gate and its exit-3 protocol.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadParser } from "./import-specifiers.mjs";
import { buildInventory } from "./contract-inventory.mjs";
import { changeSet, gate } from "./contract-plan.mjs";
import { contractOf, parseFormats } from "./format-evidence.mjs";
import { definitionSources, reaches } from "./format-sources.mjs";
import { planFormats, missingText } from "./format-plan.mjs";

if (loadParser() === null && !process.execArgv.includes("--expose-internals")) {
    const child = spawnSync(process.execPath, ["--expose-internals", ...process.argv.slice(1)], { stdio: "inherit" });
    process.exit(child.status ?? 1);
}
const parser = loadParser();
const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "contract-plan.mjs");
const fn = (body, head = "") => head + "export default function () {\n    " + body + "\n}\n";
const field = (n, t, parameters = {}) => ({ label: n, fieldname: n, fieldtype: t, ["fieldtype:" + t]: { functions: [], field: {}, vuetify: {}, parameters } });
const seedDoc = (collection, fields) => ({ name: collection, collection, pattern: "basedata", "pattern:basedata": { datafields: fields } });
const SEEDED = "fx-modules/alpha/documents/app.collections/seeded_things.json";
const STORED = "fx-modules/alpha/documents/app.collections/stored_things.json";
const BASE = {
    "fx-loaders/types/patterns/basedata.mjs": fn("return {};"),
    "fx-modules/alpha/include/fmt.mjs": 'export function fmt() {\n    return { code: { type: "String" } };\n}\n',
    "fx-modules/alpha/basedata/f1.mjs": fn("return { format: fmt() };", 'import { fmt } from "../include/fmt.mjs";\n'),
    "fx-modules/alpha/run/build.mjs": fn('return { format: { name: { type: "String" } } };'),
    "fx-modules/alpha/basedata/f2.mjs": "export default async function () {\n    const { format } = await this.run.build();\n    return { format };\n}\n",
    "fx-modules/alpha/run/shape.mjs": fn('return { label: { type: "String" } };'),
    "fx-modules/beta/basedata/f2b.mjs": fn("return { format: this.ingress(ß.module.alpha).run.shape() };"),
    "fx-modules/alpha/run/param.mjs": "export default function ({ x }) {\n    return { v: { type: x } };\n}\n",
    "fx-modules/alpha/basedata/f3.mjs": fn('return { format: this.run.param({ x: "String" }) };'),
    "fx-modules/alpha/hooks/pick.alpha.mjs": fn("return 1;"),
    "fx-modules/alpha/basedata/f4.mjs": fn('return { format: { h: { type: "String", default: ß.hooks.pick() } } };'),
    "fx-modules/gamma/basedata/f5.mjs": fn('const n = "pick";\n    return { format: { o: { type: "String", default: ß.hooks[n]() } } };'),
    "fx-modules/gamma/basedata/f7.mjs": fn('const n = "pick";\n    void ß.hooks[n];\n    return { format: { s: { type: "String" } } };'),
    "fx-modules/alpha/run/getCollectionsFormat.mjs": fn('return { c: { type: "String" } };'),
    "fx-modules/omega/basedata/collections.mjs":
        'export default async function () {\n    const format = {};\n    for (const p of ß.patterns()) format[p] = await ß.ModuleManager.getModuleExports(p, "run").getCollectionsFormat();\n    return { format };\n}\n',
    // Two commands, one in a module with a mode suffix, and their literal callers from other modules.
    "fx-modules/alpha/commands/take.mjs": "export const inputSchema = { properties: {} };\nexport async function execute() {\n    return { success: true };\n}\n",
    "fx-modules/probe@dev/commands/take.mjs": "export const inputSchema = { properties: {} };\nexport async function execute() {\n    return { success: true };\n}\n",
    "fx-modules/beta/run/viaSuffixedIngress.mjs": fn('return this.ingress(ß.module["probe@dev"]).commands.take({});'),
    "fx-modules/beta/run/viaIngress.mjs": fn("return this.ingress(ß.module.alpha).commands.take({});"),
    "fx-modules/gamma/run/viaExports.mjs": fn('return ß.ModuleManager.getModuleExports("alpha", "commands").take({});'),
    "fx-modules/delta/run/other.mjs": fn("return 1;"),
    "fx-modules/delta/hooks/other.delta.mjs": fn("return 1;"),
    "fx-modules/delta/vue/Thing.vue": "<template><div /></template>\n",
    "fx-modules/delta/selftest/probe.mjs": fn("return 1;"),
    "fx-modules/delta/tooling/tool.mjs": fn("return 1;"),
    // The own module's entry reads a global without a publisher and runs a folder loader: a dependency, never walked (I1).
    "fx-modules/alpha/module.mjs": 'export default async function () {\n    await this.loadModulesFolderFunctions("run");\n    return { merge: ß.merge };\n}\n',
    // A pattern whose own run/initDefinition sets the format from a module-context holder (as foxaction does).
    "fx-loaders/types/patterns/actions.mjs": fn("return {};"),
    "fx-modules/actions/run/initDefinition.mjs":
        "export default function ({ database, collection }) {\n    ß.actions(database).collection(collection).format.set(this.schema.format());\n}\n",
    "fx-modules/zeta/actions/a1.mjs": fn('return { name: "A1" };'),
    [SEEDED]: JSON.stringify(seedDoc("seeded_things", [field("extra", "text-field")])),
    [STORED]: JSON.stringify(seedDoc("stored_things", [field("extra", "text-field")])),
};
const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");
const filesOf = (tree) => Object.fromEntries(Object.entries(tree).map(([name, text]) => [name, { sha256: sha256(text), mode: 420 }]));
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
const live = (count = 3) => ({
    version: 1,
    defaultDatabase: "app",
    failures: [],
    collections: [
        row("f1", { code: { type: "String" } }, count),
        row("f2", { name: { type: "String" } }, count),
        row("f2b", { label: { type: "String" } }, count),
        row("f3", { v: { type: "String" } }, count),
        row("f4", { h: { type: "String", default: 1 } }, count),
        row("f5", { o: { type: "String" } }, count),
        row("f7", { s: { type: "String" } }, count),
        row("collections", { basedata: { c: { type: "String" } } }, count),
        row("seeded_things", {}, count, { source: "seeded", definition: { ...JSON.parse(BASE[SEEDED]), _seed: true } }),
        row("stored_things", {}, count, { source: "stored", definition: seedDoc("stored_things", [field("extra", "text-field"), field("memo", "text-field")]) }),
    ],
});

const scratchRoot = path.resolve("runtime/temporary");
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.mkdtempSync(path.join(scratchRoot, "format-contract-test-"));
let serial = 0;
let ran = 0;
const check = (fact, ok, detail) => {
    assert.ok(ok, fact + (detail === undefined ? "" : ": " + JSON.stringify(detail).slice(0, 600)));
    ran++;
};

// The candidate is BASE with `files` laid over it; the deployed tree is BASE.
function tree(files = {}) {
    const root = path.join(scratch, "case-" + serial++);
    const all = { ...BASE, ...files };
    for (const [name, text] of Object.entries(all)) {
        fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
        fs.writeFileSync(path.join(root, name), text);
    }
    const candidateFiles = filesOf(all);
    const deployedFiles = filesOf(BASE);
    const changes = changeSet(candidateFiles, deployedFiles);
    const inv = buildInventory({ root, parser });
    const sources = definitionSources({ inv, changes, root, parser });
    const state = (key) => sources.definitions.find((d) => d.key === key)?.state;
    const plan = (evidence = live(), more = {}) =>
        planFormats({ sources, evidence, dbThreads: ["admin", "mcp", "worker"], restarted: ["worker"], dbSites: inv.dbSites, delta: new Set(changes.map((c) => c.name)), ...more });
    const gated = (formats) => gate({ image: root, candidateFiles, deployedFiles, parser, formats, inv });
    return { root, inv, sources, state, plan, gated, candidateFiles, deployedFiles };
}
const verdict = (p, id) => p.collections.find((c) => c.id === id)?.verdict;

try {
    // Nothing changed: every definition is unchanged and no evidence is needed.
    let t = tree();
    check(
        "no change needs no evidence",
        !t.sources.needsEvidence && t.sources.definitions.every((d) => d.state === "unchanged"),
        t.sources.definitions.map((d) => d.state),
    );
    // commands/ is wired as run/ is: a call by name resolves to the command's file.
    const command = "fx-modules/alpha/commands/take.mjs";
    for (const caller of ["fx-modules/beta/run/viaIngress.mjs", "fx-modules/gamma/run/viaExports.mjs"])
        check("command call resolves: " + caller, t.inv.closure(caller).has(command), [...t.inv.closure(caller)]);
    const suffixed = t.inv.closure("fx-modules/beta/run/viaSuffixedIngress.mjs");
    check("command call resolves in a module with a mode suffix", suffixed.has("fx-modules/probe@dev/commands/take.mjs"), [...suffixed]);
    check("a computed module lookup can reach a command", reaches("module", command, t.inv.index));
    t = tree({ "fx-modules/delta/selftest/probe.mjs": fn("return 2;") });
    check("a changed selftest needs no evidence", !t.sources.needsEvidence);

    // F1: an imported builder. The definition file is unchanged; its import changed a type.
    t = tree({ "fx-modules/alpha/include/fmt.mjs": 'export function fmt() {\n    return { code: { type: "Number" } };\n}\n' });
    check("F1 imported builder: changed", t.state("f1") === "changed" && t.state("f2") === "unchanged" && t.sources.needsEvidence, t.state("f1"));
    let refusals = t.gated(parseFormats(JSON.stringify(live())));
    check(
        "F1 gate refuses the type change",
        refusals.some((r) => r.startsWith('db:app/f1: type change "String" -> "Number" code: existing records need a migration')),
        refusals,
    );
    check("F1 gate without evidence refuses", JSON.stringify(t.gated(parseFormats(""))) === JSON.stringify([missingText("no format evidence")]), t.gated(parseFormats("")));
    const order = refusals[0];
    check(
        "F1 refusal names the migration and the compatibility sequence before the full release",
        order.indexOf("migration:") < order.indexOf("compatibility sequence:") && order.endsWith("then the full release"),
    );

    // F2: a wired builder in the own module, and one reached through ingress from another module.
    t = tree({ "fx-modules/alpha/run/build.mjs": fn('return { format: { name: { type: "String" }, status: { type: "String", mandatory: true } } };') });
    check("F2 wired builder: changed", t.state("f2") === "changed" && t.state("f1") === "unchanged");
    refusals = t.gated(parseFormats(JSON.stringify(live())));
    check(
        "F2 gate refuses the new mandatory field",
        refusals.some((r) => r.startsWith("db:app/f2: new mandatory status:")),
        refusals,
    );
    t = tree({ "fx-modules/alpha/run/shape.mjs": fn('return { label: { type: "Number" } };') });
    check("F2 ingress builder: changed", t.state("f2b") === "changed" && t.gated(parseFormats(JSON.stringify(live()))).some((r) => r.startsWith("db:app/f2b: type change")));

    // F3: a builder that reads its parameter is unknown: unproven, never a gate refusal with evidence.
    t = tree({ "fx-modules/alpha/run/param.mjs": "export default function ({ x }) {\n    return { v: { type: x, mandatory: true } };\n}\n" });
    let p = t.plan();
    const f3 = p.collections.find((c) => c.id === "db:app/f3");
    check("F3 builder with parameters: unproven", t.state("f3") === "changed" && f3.verdict === "unproven" && /reads its parameter x/.test(f3.reason), f3);
    check(
        "F3 unproven wording offers no restart as a fix",
        p.unproven.some((u) => u.endsWith("record compatibility is not proven, and a full restart does not prove it")) && !/\bfix\b/.test(p.unproven.join()),
    );
    check("F3 no gate refusal with evidence", t.gated(parseFormats(JSON.stringify(live()))).length === 0);

    // F4: a hook handler the definition reads by a literal name is in its closure.
    t = tree({ "fx-modules/alpha/hooks/pick.alpha.mjs": fn("return 2;") });
    check("F4 hook-built format: changed", t.state("f4") === "changed" && t.state("f1") === "unchanged");

    // I1: a change no definition depends on and no open edge can reach changes nothing and needs no evidence.
    for (const name of ["fx-modules/delta/run/other.mjs", "fx-modules/delta/vue/Thing.vue", "fx-modules/delta/tooling/tool.mjs"]) {
        t = tree({ [name]: BASE[name] + "\n// changed\n" });
        check(
            "I1 unrelated " + name + ": every definition unchanged, no evidence",
            !t.sources.needsEvidence && t.sources.definitions.every((d) => d.state === "unchanged"),
            t.state("f5"),
        );
    }
    t = tree({ "fx-modules/alpha/module.mjs": BASE["fx-modules/alpha/module.mjs"] + "\n// changed\n" });
    check("I1 the own module entry is a dependency", t.state("f1") === "changed" && t.state("f5") === "unchanged" && t.state("collections") === "unchanged");

    // F5 and P7: an open definition (computed hook name) and a changed hook handler outside its own closure.
    t = tree({ "fx-modules/delta/hooks/other.delta.mjs": fn("return 2;") });
    check(
        "F5 open closure: possibly changed",
        t.state("f5") === "possibly" && t.state("f1") === "unchanged" && t.sources.needsEvidence,
        t.sources.definitions.map((d) => d.key + "=" + d.state),
    );
    p = t.plan();
    check(
        "F5 non-literal open definition: unproven, names the unattributed path",
        verdict(p, "db:app/f5") === "unproven" && /possibly changed via unattributed fx-modules\/delta\/hooks\/other\.delta\.mjs/.test(p.unproven.join()),
    );
    check("F5 gate without evidence refuses", t.gated({ evidence: null, reason: "timeout" })[0] === missingText("timeout"));
    // Its literal value is compared, not assumed: equal to live here, so no format change.
    check("P7 a literal open definition never reads unchanged", t.state("f7") === "possibly" && verdict(p, "db:app/f7") === "none");

    // P6: only getCollectionsFormat changes: the collections definition is not unchanged and reads unproven.
    t = tree({ "fx-modules/alpha/run/getCollectionsFormat.mjs": fn('return { c: { type: "Number" } };') });
    check("P6 getCollectionsFormat change: collections is changed", t.state("collections") === "changed" && t.sources.composition.length === 1);
    check("P6 collections format unknown", verdict(t.plan(), "db:app/collections") === "unproven");

    // Drive mismatch (foxaction): the pattern's initDefinition replaces the format. Static reads unknown, never "no field".
    const a1 = (s) => s.definitions.find((d) => d.key === "a1");
    check("pattern-set format: static reads unknown", /actions pattern sets the format in fx-modules\/actions\/run\//.test(a1(tree().sources).value().format.$opaque));
    t = tree({ "fx-modules/actions/run/initDefinition.mjs": BASE["fx-modules/actions/run/initDefinition.mjs"] + "// changed\n" });
    check("pattern-set format: its initDefinition is in the closure", a1(t.sources).state === "changed" && t.state("f1") === "unchanged");

    // Seeds: a seeded definition follows its seed; a stored one wins over its seed.
    t = tree({ [SEEDED]: JSON.stringify(seedDoc("seeded_things", [field("extra", "numeric-field")])) });
    p = t.plan();
    check("seeded: the seed type change refuses", verdict(p, "db:app/seeded_things") === "refuse" && p.refusals.some((r) => r.startsWith("db:app/seeded_things: type change")));
    t = tree({ [STORED]: JSON.stringify(seedDoc("stored_things", [field("extra", "numeric-field")])) });
    p = t.plan();
    const stored = p.collections.find((c) => c.id === "db:app/stored_things");
    check("stored: the stored definition wins", stored.classes.length === 0 && /stored definition wins/.test(stored.seedLine) && p.refusals.length === 0, stored);
    t = tree({ [SEEDED]: JSON.stringify(seedDoc("seeded_things", [field("extra", "text-field"), field("note", "text-field")])) });
    p = t.plan();
    check(
        "seeded addition: coordinated, worker ready before its peers",
        verdict(p, "db:app/seeded_things") === "coordinated" && JSON.stringify(p.edges) === '[["admin","worker"],["mcp","worker"]]',
        p,
    );

    // The exit-3 protocol of the gate CLI. Classes, verdicts and the evidence itself: test-format-plan.mjs.
    t = tree({ "fx-modules/alpha/include/fmt.mjs": 'export function fmt() {\n    return { code: { type: "Number" } };\n}\n' });
    const receipt = (files, name) => fs.writeFileSync(path.join(scratch, name), JSON.stringify({ files })) || path.join(scratch, name);
    const args = ["--expose-internals", CLI, "gate", "--image", t.root, "--candidate", receipt(t.candidateFiles, "cand.json"), "--deployed", receipt(t.deployedFiles, "dep.json")];
    let r = spawnSync(process.execPath, args, { encoding: "utf8" });
    check(
        "gate CLI exit 3 asks for the format evidence",
        r.status === 3 && r.stdout.startsWith("needs format evidence: basedata/f1 (changed via fx-modules/alpha/include/fmt.mjs)"),
        r,
    );
    fs.writeFileSync(path.join(scratch, "formats.txt"), JSON.stringify(live()) + "\n");
    r = spawnSync(process.execPath, [...args, "--formats", path.join(scratch, "formats.txt")], { encoding: "utf8" });
    check("gate CLI with evidence refuses the type change", r.status === 1 && r.stdout.startsWith("contract refusal: db:app/f1: type change"), r);
    r = spawnSync(process.execPath, [...args, "--formats", "missing"], { encoding: "utf8" });
    check("gate CLI with missing evidence refuses", r.status === 1 && r.stdout.trim() === "contract refusal: " + missingText("no format evidence"), r);
} finally {
    fs.rmSync(scratch, { recursive: true, force: true });
}
process.stdout.write("format contract: " + ran + " checks passed\n");
