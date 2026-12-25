// @DOC Classifies every database format change of a candidate against the live evidence and gives each collection its verdict: refuse, unproven, coordinated over the database threads, waves, or no change.
//
// contract-plan.mjs calls planFormats() from rollout (advisory) and gate (blocking refusals only). Inputs: the
// format-sources.mjs result, the live evidence of format-evidence.mjs, the threads that host the database module
// (every possible reader and writer; null when unknown), the threads the plan already restarts, the named database
// sites and the changed paths. Mechanism: mold rule 3 drops a field the writer's format does not declare, so an old
// thread that saves after a new field exists loses it; hence an added field on a molded pattern is coordinated over
// those threads, and only default changes, non-unique index changes and rawjson additions may roll in waves.
// Rules and wording: @boilerplate/documentation/format-contracts.md.
import { contractOf } from "./format-evidence.mjs";
import { opaque } from "./format-static.mjs";
import { definitionSources, fieldtypeOf } from "./format-sources.mjs";

const ATTRS = ["type", "mandatory", "unique", "default", "validate", "validators", "reference"];
const json = (v) => JSON.stringify(v ?? null);
const reason = (v) => (opaque(v) ? v.$opaque : null);
export const MIGRATION_PATHS =
    "existing records need a migration or a compatibility sequence before any release — migration: a <YYYY-MM-DD>-<slug> module in a *migration-modules " +
    "collection rewrites the stored records; compatibility sequence: add the new shape as optional, backfill it, then constrain it or switch the readers, " +
    "and remove the old shape in a later release; then the full release";
export const unprovenText = (id, why) => "scoped rollout unproven: " + id + ": " + why + "; record compatibility is not proven, and a full restart does not prove it";

// The sources a reference datafield searches (datafields module.md, "Reference sources"): the valid `selections`
// rows, else the legacy `selection` (one object or rows) that a revision before the migration
// @migration-modules/2026-12-09-reference-selections still holds and its composer read. The migration moves that
// `selection` into `selections` with the same targets, so the move is no reference change. Icons are presentation.
function referenceOf({ selections, selection }) {
    if (opaque(selections) || opaque(selection)) return json(opaque(selections) ? selections : selection);
    const rows = (v) => (Array.isArray(v) ? v : v && typeof v === "object" ? [v] : []).filter((s) => s?.database && s?.collection);
    const picked = Array.isArray(selections) && rows(selections).length > 0 ? rows(selections) : rows(selection);
    return picked.length > 0 ? json(picked.map(({ database, collection, query }) => ({ database, collection, query: query || null }))) : null;
}

// The contract of a stored or seeded definition document, from its formalization (data against data).
export function formalContract(doc) {
    if (opaque(doc)) return { "*": doc };
    const fields = {};
    const datafields = doc?.["pattern:" + doc?.pattern]?.datafields;
    if (opaque(datafields)) return { "*": datafields };
    for (const df of Array.isArray(datafields) ? datafields : []) {
        if (opaque(df) || typeof df?.fieldname !== "string") return { "*": opaque(df) ? df : { $opaque: "a datafield without a literal fieldname" } };
        const block = df["fieldtype:" + df.fieldtype] ?? {};
        const p = block.parameters ?? {};
        const { elements, entries, subformat } = block.field ?? {};
        fields[df.fieldname] = {
            type: json([df.fieldtype, elements, entries, subformat]),
            mandatory: p.mandatory === true,
            unique: p.unique === true,
            default: p.default === undefined ? null : json(p.default),
            validate: (block.functions ?? []).length > 0 ? json(block.functions) : null,
            validators: null,
            reference: referenceOf(block.field ?? {}),
        };
    }
    return fields;
}

// The class of every difference: { cls, field, kind: compatible | blocking | unknown, wave }.
export function classify(live, cand, rawjson) {
    const out = [];
    const star = cand["*"] ?? live["*"];
    if (star) return [{ cls: "not literal: " + (reason(star) ?? "unknown"), field: "*", kind: "unknown" }];
    const added = Object.keys(cand).filter((f) => !(f in live));
    const removed = Object.keys(live).filter((f) => !(f in cand));
    for (const f of added) {
        const c = cand[f];
        if (opaque(c)) out.push({ cls: "not literal: " + c.$opaque, field: f, kind: "unknown" });
        else if (removed.length > 0) out.push({ cls: "rename (removed " + removed.join(",") + ", added)", field: f, kind: "blocking" });
        else if (c.mandatory === true || opaque(c.mandatory)) out.push({ cls: "new mandatory", field: f, kind: "blocking" });
        else if (c.unique === true || opaque(c.unique)) out.push({ cls: "new unique", field: f, kind: "blocking" });
        else out.push({ cls: "added optional", field: f, kind: "compatible", wave: rawjson });
    }
    for (const f of removed) out.push({ cls: "field removed", field: f, kind: "compatible", wave: rawjson });
    for (const f of Object.keys(cand).filter((x) => x in live)) {
        const [l, c] = [live[f], cand[f]];
        if (opaque(c)) {
            out.push({ cls: "not literal: " + c.$opaque, field: f, kind: "unknown" });
            continue;
        }
        for (const a of ATTRS) {
            if (json(l[a]) === json(c[a])) continue;
            if (opaque(c[a])) out.push({ cls: "not literal " + a + ": " + c[a].$opaque, field: f, kind: "unknown" });
            else if (a === "type") out.push({ cls: "type change " + l.type + " -> " + c.type, field: f, kind: "blocking" });
            else if ((a === "mandatory" || a === "unique") && c[a] === true) out.push({ cls: "new " + a, field: f, kind: "blocking" });
            else if (a === "mandatory" || a === "unique" || ((a === "validate" || a === "validators") && c[a] === null))
                out.push({ cls: "constraint relaxed: " + a, field: f, kind: "compatible", wave: rawjson });
            else if (a === "reference") out.push({ cls: "reference target change", field: f, kind: "blocking" });
            else if (a === "default") out.push({ cls: "default changed", field: f, kind: "compatible", wave: true });
            else out.push({ cls: "validation added or changed", field: f, kind: "blocking" });
        }
    }
    return out;
}

// Declared definition indexes (stored and seeded definitions): an added unique one blocks, any other change rolls.
function indexClasses(liveDef, candDef) {
    const set = (d) => new Map((Array.isArray(d?.indexes) ? d.indexes : []).map((i) => [json(i), i]));
    const [l, c] = [set(liveDef), set(candDef)];
    const out = [];
    for (const [k, i] of c)
        if (!l.has(k))
            out.push(i?.unique === true ? { cls: "new unique index", field: k, kind: "blocking" } : { cls: "non-unique index changed", field: k, kind: "compatible", wave: true });
    for (const k of l.keys()) if (!c.has(k)) out.push({ cls: "non-unique index changed", field: k, kind: "compatible", wave: true });
    return out;
}

// Decision (auditor finding I2): a candidate collection without a live row is unknown, never a new collection with 0
// records. The evidence cannot tell a new collection from one it could not read, and "new" would downgrade every
// blocking class.
const absent = (database, collection, pattern) => ({ database, collection, pattern, source: "absent", count: null, rawjson: false, contract: {} });
const absentCand = (row) => ({ "*": { $opaque: "no live row for " + row.database + "." + row.collection + " in the evidence (new, or not readable)" } });

// The candidate side per live (or absent) collection: [{ row, cand: contract, spread, via, seedLine?, indexes? }].
function candidates(sources, evidence) {
    const rows = evidence.collections;
    const def = evidence.defaultDatabase;
    const out = new Map();
    const put = (row, entry) => out.set(row.database + "\0" + row.collection, { row, ...entry, ...(row.source === "absent" ? { cand: absentCand(row), liveContract: {} } : {}) });
    const children = (row) => rows.filter((r) => r.source === "contextual" && r.template === row.collection && r.database === row.database);
    for (const d of sources.definitions.filter((x) => x.state !== "unchanged")) {
        const v = d.value();
        const named = !opaque(v) && typeof v?.collection === "string" ? v.collection : d.key;
        const database = !opaque(v) && typeof v?.database === "string" ? v.database : null;
        const cand = opaque(v) ? { "*": v } : opaque(v?.format) ? { "*": v.format } : contractOf(v?.format ?? {});
        const via = (d.state === "possibly" ? "possibly changed via " : "changed via ") + d.via;
        let matched = rows.filter(
            (r) => r.collection === named && (database === null ? r.pattern === d.pattern && ["program", "unknown"].includes(r.source) : r.database === database),
        );
        if (matched.length === 0) matched = [absent(database ?? def, named, d.pattern)];
        for (const row of matched) for (const r of [row, ...children(row)]) put(r, { cand, spread: "program", via, rawjson: v?.flags?.rawjson === true });
    }
    for (const s of sources.seeds.filter((x) => x.state === "changed")) {
        const doc = s.value();
        const database = s.database ?? def;
        const collection = !opaque(doc) && typeof doc?.collection === "string" ? doc.collection : s.name;
        const row = rows.find((r) => r.database === database && r.collection === collection);
        const via = "changed via " + s.file;
        if (row?.source === "stored") {
            const differs = json(formalContract(doc)) !== json(formalContract(row.definition));
            put(row, {
                cand: null,
                spread: "stored",
                via,
                seedLine: differs ? "seed " + s.file + " differs from the stored definition; the stored definition wins (no _seed marker)" : null,
            });
        } else if (row?.source === "seeded" || !row)
            for (const r of row ? [row, ...children(row)] : [absent(database, collection, doc?.pattern ?? null)])
                put(r, {
                    cand: formalContract(doc),
                    liveContract: row ? formalContract(row.definition) : {},
                    spread: "seeded",
                    via,
                    indexes: indexClasses(row?.definition, doc),
                });
    }
    for (const file of sources.composition) {
        const t = fieldtypeOf(file);
        for (const row of rows.filter((r) => (r.source === "stored" || r.source === "seeded") && !out.has(r.database + "\0" + r.collection))) {
            if (t !== null && !JSON.stringify(row.definition ?? {}).includes('"fieldtype":"' + t + '"')) continue;
            for (const r of [row, ...children(row)]) put(r, { cand: { "*": { $opaque: "composition changed: " + file } }, spread: "program", via: "changed via " + file });
        }
    }
    return [...out.values()];
}

// planFormats: { collections, refusals, unproven, groups, edges, includes }.
export function planFormats({ sources, evidence, dbThreads, restarted = [], dbSites = [], delta = new Set() }) {
    const result = { collections: [], refusals: [], unproven: [], groups: [], edges: [], includes: [] };
    const restartedSet = new Set(restarted);
    for (const c of candidates(sources, evidence)) {
        const { row } = c;
        const id = "db:" + row.database + "/" + row.collection;
        const rawjson = row.rawjson === true || c.rawjson === true;
        const classes = c.cand === null ? [] : [...classify(c.liveContract ?? row.contract ?? {}, c.cand, rawjson), ...(c.indexes ?? [])];
        const count = row.count;
        for (const k of classes.filter((x) => x.kind === "blocking" && count === 0)) (k.kind = "compatible"), (k.downgraded = true);
        const entry = { id, row, via: c.via, spread: c.spread, seedLine: c.seedLine ?? null, classes, count, threads: dbThreads, verdict: "none", reason: null };
        entry.unchanged = dbThreads ? dbThreads.filter((t) => !restartedSet.has(t)) : null;
        result.collections.push(entry);
        const blocking = classes.filter((k) => k.kind === "blocking");
        const unknown = classes.filter((k) => k.kind === "unknown");
        const sites = dbSites.filter((s) => (s.database ?? evidence.defaultDatabase) === row.database && s.collection === row.collection);
        entry.sites = sites;
        const risky = classes.some((k) => k.cls === "added optional")
            ? sites.find((s) => s.side === "writer" && s.style !== "preserve" && s.style !== "create" && !delta.has(s.file))
            : null;
        if (blocking.length > 0) {
            entry.verdict = "refuse";
            for (const k of blocking) result.refusals.push(id + ": " + k.cls + " " + k.field + ": " + MIGRATION_PATHS);
        } else if (classes.length === 0) continue;
        else if (unknown.length > 0 || dbThreads === null || risky) {
            entry.verdict = "unproven";
            entry.reason =
                unknown.length > 0
                    ? "the candidate format is unknown (" + unknown[0].field + ": " + unknown[0].cls + "; " + c.via + ")"
                    : dbThreads === null
                      ? "the threads that read and write the collection are unknown"
                      : "writer " + risky.file + ":" + risky.line + " (" + risky.style + " style) in unchanged code may drop the added field";
            result.unproven.push(unprovenText(id, entry.reason));
        } else if (classes.every((k) => k.wave === true && !k.downgraded)) entry.verdict = "waves";
        else {
            entry.verdict = "coordinated";
            result.groups.push({ threads: [...dbThreads], ids: [id] });
            for (const t of dbThreads.filter((x) => !restartedSet.has(x) && !result.includes.some((i) => i.thread === x)))
                result.includes.push({ thread: t, reason: "reads and writes " + id + " (unchanged source)" });
        }
        // A seeded definition is installed on the worker during its boot, locally; the other threads read it at their own start.
        if (c.spread === "seeded" && dbThreads && entry.verdict !== "refuse")
            for (const t of dbThreads.filter((x) => x !== "worker")) if (!result.edges.some(([a]) => a === t)) result.edges.push([t, "worker"]);
    }
    return result;
}

export const missingText = (why) => "database format gate did not run: live definitions unreadable (" + why + ")";
// What made the evidence necessary, for the gate's exit-3 line and the plan: definitions, seeds, composition files.
export const needed = (sources) => [
    ...sources.definitions
        .filter((d) => d.state !== "unchanged")
        .map((d) => d.pattern + "/" + d.key + " (" + (d.state === "possibly" ? "possibly changed via " : "changed via ") + d.via + ")"),
    ...sources.seeds.filter((x) => x.state === "changed").map((x) => "seed " + x.file),
    ...sources.composition.map((x) => "composition " + x),
];

// The database part of a rollout or gate. formats: { evidence, reason } (format-evidence.mjs parseFormats) or undefined
// when the caller has none. Returns { sources, plan, missing }: plan null when no definition can have changed or the
// evidence is missing; missing names why the evidence is absent although it is needed.
export function formatsFor({ inv, root, parser, changes, deployedFiles, dev = null, formats, dbThreads = null, restarted = [], delta }) {
    const sources = definitionSources({ inv, changes, root, parser, deployed: deployedFiles !== null, dev });
    if (!sources.needsEvidence) return { sources, plan: null, missing: null };
    if (!formats?.evidence) return { sources, plan: null, missing: formats?.reason ?? "no format evidence" };
    return { sources, plan: planFormats({ sources, evidence: formats.evidence, dbThreads, restarted, dbSites: inv.dbSites, delta }), missing: null };
}
