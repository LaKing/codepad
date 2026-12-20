// @DOC Versioned resource snapshots and diffs for formats, contextual templates, references, fixtures, permissions, configs and mutable data contracts.
import fs from "node:fs";
import path from "node:path";
import { contractOf } from "./format-evidence.mjs";
import { formalContract } from "./format-plan.mjs";
import { codePointCompare, own, same, serializeReceipt } from "./release-receipt.mjs";
import { publicPath } from "./selftest-paths.mjs";
import { digest, exactText, isSensitiveName, queryVersion, safeName, versionOf } from "./selftest-resource-values.mjs";

export const RESOURCES_SCHEMA = "selftest-resources/v1";

// The digest covers the read state too: a failed read never has the digest of a complete one.
const snapshotDigest = ({ defaultDatabase, stale, inaccessible, resources }) => digest(serializeReceipt({ defaultDatabase, stale, inaccessible, resources }));

// The resource of one file in <module>/documents/ (@boilerplate-loaders/documents/module.md, "Directory convention"),
// or null for another path. A definition seed names the collection it defines, a fixture the collection it fills.
// database null: the file applies to every database. Key and path hold the public path of the file.
export function documentResource(file, defaultDb) {
    const rel = publicPath(file);
    if (!/^[^/]+\/[^/]+\/documents\//.test(rel)) return null;
    const dir = rel.split("/").length > 4 ? rel.split("/")[3] : null;
    const dot = dir?.indexOf(".") ?? -1;
    const database = dot === 0 ? null : dot > 0 ? dir.slice(0, dot) : defaultDb;
    const target = dir === null ? null : dir.slice(dot + 1);
    const kind = target === "collections" ? "seed" : "fixture";
    const collection = kind === "seed" ? rel.split("/")[4].replace(/\.(json|mjs)$/, "") : target;
    return { key: kind + ":" + rel, kind, path: rel, database, collection };
}

// Extracts referenced collection IDs (`<db>/<collection>`) from a normalized format contract.
function extractReferences(contract, defaultDb) {
    const refs = new Set();
    for (const field of Object.values(contract ?? {})) {
        if (!field || typeof field !== "object" || !field.reference) continue;
        try {
            const parsed = typeof field.reference === "string" ? JSON.parse(field.reference) : field.reference;
            const list = Array.isArray(parsed) ? parsed : [parsed];
            for (const item of list) {
                // A composed datafield names { database, collection }, a program definition { db, col }.
                const collection = item?.collection ?? item?.col;
                if (typeof collection === "string") refs.add((item.database ?? item.db ?? defaultDb ?? "default") + "/" + collection);
            }
        } catch {
            // Opaque or non-JSON reference string; handled via format fingerprint change.
        }
    }
    return [...refs].sort(codePointCompare);
}

// Builds a sanitized, deterministic resource snapshot (`selftest-resources/v1`) from live format evidence,
// non-secret config files, fixture files, permissions, env keys, and optional query/absence state.
// Never persists raw secrets, tokens, personal data, raw document bodies or error text: `inaccessible` holds names only,
// and the collector's failures, which quote driver errors, are counted. Evidence that is absent or has no failures
// list was not read; an empty collection list with no failures is a known absence.
export function buildResourceSnapshot({
    root = null,
    formatEvidence = null,
    config = {},
    env = {},
    permissions = {},
    queries = [],
    fixtures = {},
    volatileInputs = [],
    inaccessible = [],
    stale = false,
} = {}) {
    const resources = {};
    const defaultDb = formatEvidence?.defaultDatabase ?? "default";
    const unread = inaccessible.map((name) => (isSensitiveName(name) ? digest(String(name)) : safeName(name)));
    if (!Array.isArray(formatEvidence?.collections) || !Array.isArray(formatEvidence?.failures)) unread.push("format-evidence");
    else if (formatEvidence.failures.length > 0) unread.push("format-evidence (" + formatEvidence.failures.length + " failed reads)");

    for (const row of formatEvidence?.collections ?? []) {
        const db = row.database ?? defaultDb;
        const id = db + "/" + row.collection;
        const effectiveContract = row.contract ?? (row.definition ? formalContract(row.definition) : contractOf(row.format ?? {}));
        const refs = extractReferences(effectiveContract, db);
        // The server gives the indexes in no fixed order. The order of the keys in one index is a part of the index.
        const indexes = Array.isArray(row.indexes) ? [...row.indexes].sort((a, b) => codePointCompare(String(a?.name), String(b?.name))) : null;
        const unknownSource = row.source === undefined || row.source === "unknown";
        const unread = unknownSource ? "the definition source could not be read" : indexes === null ? "the indexes could not be read" : null;
        const version = versionOf({ contract: effectiveContract, indexes, pattern: row.pattern ?? null, rawjson: row.rawjson === true });
        resources["format:" + id] = {
            kind: "format",
            database: db,
            collection: row.collection,
            source: row.source ?? "unknown",
            template: row.template ?? null,
            references: refs,
            fingerprint: version.fingerprint,
            volatile: unread !== null || version.volatile,
            volatileReason: unread ?? version.volatileReason ?? null,
        };
        if (row.source === "contextual" && row.template) {
            resources["contextual:" + id] = {
                kind: "contextual",
                database: db,
                collection: row.collection,
                template: db + "/" + row.template,
                ...versionOf({ template: row.template, contract: effectiveContract }),
            };
        }
        if (row.source === "stored") {
            resources["stored:" + id] = { kind: "stored", database: db, collection: row.collection, ...versionOf(row.definition ?? effectiveContract) };
        }
        for (const r of refs) {
            resources["ref:" + id + "->" + r] = { kind: "ref", from: id, target: r, fingerprint: digest(r), volatile: false };
        }
    }

    const cfgEntries = { ...config };
    if (root) {
        try {
            for (const name of fs.readdirSync(path.join(root, "config")).sort(codePointCompare)) {
                if (!name.endsWith(".json")) continue;
                const full = path.join(root, "config", name);
                // The value of a sensitive name is never read: the loop below reports the input as volatile.
                if (fs.statSync(full).isFile()) cfgEntries[name] = isSensitiveName(name) ? null : fs.readFileSync(full, "latin1"); // one character per byte
            }
        } catch (err) {
            if (err.code !== "ENOENT" || fs.existsSync(path.join(root, "config"))) unread.push("config/");
        }
    }
    for (const [kind, inputs] of Object.entries({ config: cfgEntries, env })) {
        for (const [k, v] of Object.entries(inputs)) {
            resources[kind + ":" + k] = isSensitiveName(k)
                ? { kind, key: k, fingerprint: null, volatile: true, volatileReason: "sensitive " + kind + " input without safe version identifier" }
                : { kind, key: k, ...versionOf(v) };
        }
    }

    for (const [name, v] of Object.entries(permissions)) {
        const scope = safeName(name);
        resources["permission:" + scope] = { kind: "permission", scope, ...versionOf(v) };
    }
    for (const [rel, v] of Object.entries(fixtures)) {
        const doc = documentResource(rel, defaultDb) ?? { key: "fixture:" + safeName(rel), kind: "fixture", path: safeName(rel), database: null, collection: null };
        resources[doc.key] = { kind: doc.kind, path: doc.path, database: doc.database, collection: doc.collection, ...versionOf(v) };
    }
    // An existence check depends on empty against non-empty, so a count answers it. A test that reads the records needs a
    // version: the same count can hold other records. The two contracts of one query are two resources.
    for (const q of queries) {
        const named = typeof q.name === "string" && q.name !== "";
        // A filter without an exact text gives no digest for the key, so this key can stand for more than one query.
        const shape = named && (q.filter === undefined || q.filter === null) ? undefined : exactText([named ? null : q.name, q.filter]);
        const label = [named && safeName(q.name), shape !== undefined && (shape === null ? "filter" : digest(shape)), q.absenceCheck === true ? "existence" : "records"];
        const qid = "query:" + (q.database ?? defaultDb) + "/" + q.collection + "#" + label.filter(Boolean).join(":");
        const empty = Number.isInteger(q.matchCount) && q.matchCount >= 0 ? q.matchCount === 0 : null;
        const byExistence = q.absenceCheck === true && empty !== null;
        const version = byExistence ? queryVersion(empty ? "empty" : "not empty") : queryVersion(q.versionId);
        const entry = {
            kind: "query",
            database: q.database ?? defaultDb,
            collection: q.collection,
            absenceCheck: q.absenceCheck === true,
            empty,
            ...version,
            ...(shape === null ? { fingerprint: null, volatile: true, volatileReason: "the name or the filter of the query has no exact text" } : {}),
        };
        const other = own(resources, qid);
        // Two reads of one query that disagree saw different states. Neither of them can win.
        resources[qid] =
            other === undefined || same(other, entry) ? entry : { ...entry, empty: null, fingerprint: null, volatile: true, volatileReason: "two reads of the query disagree" };
    }
    for (const v of volatileInputs) {
        const key = safeName(typeof v === "string" ? v : v.key);
        resources[key] = { kind: "volatile", key, fingerprint: null, volatile: true, volatileReason: "unversioned volatile input" };
    }

    const ordered = Object.fromEntries(
        Object.keys(resources)
            .sort(codePointCompare)
            .map((k) => [k, resources[k]]),
    );
    const snapshot = {
        schema: RESOURCES_SCHEMA,
        defaultDatabase: defaultDb,
        stale: stale !== false,
        inaccessible: [...new Set(unread)].sort(codePointCompare),
        resources: ordered,
    };
    return { ...snapshot, digest: snapshotDigest(snapshot) };
}

// What one side cannot prove. comparable false: the side has no trusted resources to compare. A snapshot whose digest
// does not match is not quoted: another builder can have written raw text in it.
function inspectSide(snapshot, side) {
    const uncertain = (code, reason) => ({ code, scope: "full", reason: side + " resource snapshot: " + reason });
    const refuse = (code, reason) => ({ comparable: false, found: [uncertain(code, reason)] });
    if (snapshot === null) return refuse("missing-resource-" + side, "only the other side was supplied");
    if (snapshot.schema !== RESOURCES_SCHEMA) return refuse("invalid-resource-snapshot", snapshot.problem ?? "not a " + RESOURCES_SCHEMA + " document");
    const found = snapshot.stale === false ? [] : [uncertain("stale-resource-snapshot", "marked stale")];
    const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
    const trusted = isObject(snapshot.resources) && Array.isArray(snapshot.inaccessible) && snapshot.digest === snapshotDigest(snapshot);
    if (trusted) found.push(...snapshot.inaccessible.map((name) => uncertain("inaccessible-data", "could not read " + name)));
    else found.push(uncertain("invalid-resource-snapshot", "the content is malformed or does not match its digest"));
    return { comparable: trusted, found };
}

// Compares two resource snapshots and returns changed/added/removed/volatile resource events. No snapshot at all is a
// source-only request. Each other gap on either side is an uncertainty that names the side. `before` and `after` are the
// trusted resources, empty when one side cannot be compared.
export function diffResourceSnapshots({ baseline = null, candidate = null }) {
    const events = [];
    if (baseline === null && candidate === null) return { events, uncertainties: [], before: {}, after: {} };
    const sides = [inspectSide(baseline, "baseline"), inspectSide(candidate, "candidate")];
    const uncertainties = sides.flatMap((side) => side.found);
    if (!sides.every((side) => side.comparable)) return { events, uncertainties, before: {}, after: {} };

    // A read without a database name goes to the default database, so it now reads other data than its key shows.
    if (baseline.defaultDatabase !== candidate.defaultDatabase)
        uncertainties.push({ code: "default-database-changed", scope: "full", reason: "the default database changed: code that names no database reads another one" });
    const before = baseline.resources;
    const after = candidate.resources;
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort(codePointCompare);

    for (const key of keys) {
        const b = own(before, key);
        const a = own(after, key);
        if (a?.volatile || b?.volatile) {
            const [entry, side] = a?.volatile ? [a, "candidate"] : [b, "baseline"];
            events.push({ key, kind: entry.kind, change: "volatile", entry, reason: entry.volatileReason + " (" + side + ")" });
            continue;
        }
        if (b === undefined && a !== undefined) {
            events.push({ key, kind: a.kind, change: "added", entry: a, reason: "resource " + key + " was added" });
        } else if (b !== undefined && a === undefined) {
            events.push({ key, kind: b.kind, change: "removed", entry: b, reason: "resource " + key + " was removed" });
        } else if (!same(b, a)) {
            const queryFlip = a.kind === "query" && b.empty === true && a.empty === false;
            events.push({
                key,
                kind: a.kind,
                change: queryFlip ? "query-became-non-empty" : "modified",
                entry: a,
                previous: b,
                reason: queryFlip ? "query " + key + " matched a new record (was empty)" : "resource " + key + " changed",
            });
        }
    }
    return { events, uncertainties, before, after };
}
