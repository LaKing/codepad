#!/usr/bin/env node
// @DOC The live side of the database-format contract: a read-only projection of every collection's effective format, definition source, indexes and record count, sent to a deployment as cli.sh eval text.
//
// Usage: node @boilerplate/tooling/format-evidence.mjs --print-eval
//
// Mechanism: quick-plan.sh (bp_format_evidence) and quick-deploy.sh send the --print-eval text to the deployed worker
// through the configured `cli.sh eval`, so the host runs this candidate's projection even when its own code predates
// it. contractOf and collectLive are therefore self-contained: they close over nothing in this module, and the eval
// text is their source. collectLive calls no write API (no define, save, registry or index ensure).
// format-plan.mjs and the collections selftests call contractOf on the static side too: one projection, one
// normalisation of function text, on both sides. Rules: @boilerplate/documentation/format-contracts.md.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The contract of a format: { "<dotted field path>": { type, mandatory, unique, default, validate, validators, reference } }.
// A field node or an attribute that is { $opaque: reason } stays an opaque marker: the planner reads it as unknown.
// A function, or a { $source: text } marker from the static side, becomes { $fn: hash } of its text with every run of
// white space folded to one space. texts, when given, collects that normalised text per "<path> <attribute>".
export function contractOf(format, texts) {
    const norm = (text) => String(text).replace(/\s+/g, " ").trim();
    const hash = (text) => {
        let h = 0x811c9dc5;
        for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
        return h.toString(16).padStart(8, "0") + ":" + text.length;
    };
    const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
    const stable = (v) => {
        if (Array.isArray(v)) return v.map(stable);
        if (!isObject(v)) return v;
        return Object.fromEntries(
            Object.keys(v)
                .sort()
                .map((k) => [k, stable(v[k])]),
        );
    };
    const value = (v, where) => {
        if (v === undefined) return null;
        if (isObject(v) && typeof v.$opaque === "string") return { $opaque: v.$opaque };
        const text = typeof v === "function" ? v.toString() : isObject(v) && typeof v.$source === "string" ? v.$source : null;
        if (text === null) return JSON.stringify(stable(v)) ?? null;
        if (texts) texts[where] = norm(text);
        return { $fn: hash(norm(text)) };
    };
    const fields = {};
    const walk = (fmt, prefix) => {
        if (isObject(fmt) && typeof fmt.$opaque === "string") return (fields[prefix || "*"] = { $opaque: fmt.$opaque });
        if (!isObject(fmt)) return;
        for (const key of Object.keys(fmt)) {
            const node = fmt[key];
            const at = prefix + key;
            if (!isObject(node)) continue;
            if (typeof node.$opaque === "string") {
                fields[at] = { $opaque: node.$opaque };
                continue;
            }
            const reference = node.vuetiform?.sources ?? node.source;
            fields[at] = {
                type: value(node.type, at + " type"),
                mandatory: node.mandatory === true || (isObject(node.mandatory) ? value(node.mandatory, at + " mandatory") : false),
                unique: node.unique === true || (isObject(node.unique) ? value(node.unique, at + " unique") : false),
                default: value(node.default, at + " default"),
                validate: value(node.validate, at + " validate"),
                validators: value(node.validators, at + " validators"),
                reference: value(reference, at + " reference"),
            };
            if (node.format !== undefined) walk(node.format, at + ".");
            if (node.element !== undefined) walk({ "[]": node.element }, at + ".");
            if (isObject(node.formats)) for (const branch of Object.keys(node.formats)) walk(node.formats[branch], at + "." + branch + ".");
        }
    };
    walk(format, "");
    return fields;
}

// One read-only pass over the database registry of the thread that runs it (the worker), restricted namespaces
// included: per collection its pattern, definition source, rawjson flag, contract, stored definition document,
// indexes and estimated record count. It runs as system; where the driver still refuses the indexes or the count,
// they are null and named in failures, and a null count never downgrades a blocking class.
export async function collectLive(ß, contractOf) {
    const out = { version: 1, defaultDatabase: ß.DEFAULT_DATABASE ?? null, collections: [], failures: [] };
    const fail = (where, e) => out.failures.push(where + ": " + (e?.message ?? String(e)));
    const asSystem = typeof ß.context?.runAsSystem === "function" ? (fn) => ß.context.runAsSystem(fn) : (fn) => fn();
    const plain = (doc) => {
        const copy = JSON.parse(JSON.stringify(doc));
        for (const key of Object.keys(copy)) if (key.startsWith("_") && key !== "_seed") delete copy[key];
        return copy;
    };
    return asSystem(async () => {
        // [collection, Collection, restricted] per database. A restricted namespace is never published to ß.database()
        // (its define() declines it); only flags.restricted basedata exists, so its basedata collection is read instead.
        // A raw restricted namespace (registerRestrictedRaw, no definition) has no basedata collection: no format to read.
        const names = new Map(
            ß.database.databases().map((db) => [
                db,
                ß
                    .database(db)
                    .collections()
                    .map((c) => [c, ß.database(db).collection(c), false]),
            ]),
        );
        for (const ns of ß.db?.restrictions?.() ?? []) {
            const [database, collection] = [ns.slice(0, ns.indexOf(".")), ns.slice(ns.indexOf(".") + 1)];
            const C = ß.basedata(database).collection(collection);
            if (C?.exists?.() === false) continue;
            if (!names.has(database)) names.set(database, []);
            if (!names.get(database).some(([c]) => c === collection)) names.get(database).push([collection, C, true]);
        }
        for (const [database, list] of names) {
            let defs = null;
            try {
                const meta = ß.database(database).collection("collections");
                defs = new Map((await meta().find({}).toArray()).map((d) => [d.collection, d]));
            } catch (e) {
                fail(database + ".collections", e);
            }
            for (const [collection, C, restricted] of list) {
                try {
                    const flags = C.flags().list();
                    const doc = defs?.get(collection);
                    const source = flags.contextual_instance
                        ? "contextual"
                        : defs === null
                          ? "unknown"
                          : !doc || doc.predefined
                            ? "program"
                            : doc._seed === true
                              ? "seeded"
                              : "stored";
                    const row = {
                        database,
                        collection,
                        pattern: C.pattern?.name ?? null,
                        source,
                        template: flags.contextual_template ?? null,
                        rawjson: flags.rawjson === true,
                        restricted,
                    };
                    row.contract = contractOf(C.format());
                    if (source === "stored" || source === "seeded") row.definition = plain(doc);
                    try {
                        row.indexes = (await C().indexes()).filter((i) => i.name !== "_id_").map((i) => ({ name: i.name, key: i.key, unique: i.unique === true }));
                        row.count = await C().estimatedDocumentCount();
                    } catch (e) {
                        fail(database + "." + collection + " indexes and count", e);
                        row.indexes = null;
                        row.count = null;
                    }
                    out.collections.push(row);
                } catch (e) {
                    fail(database + "." + collection, e);
                }
            }
        }
        return out;
    });
}

// The cli.sh eval text: an expression whose value is the evidence as one JSON line (cli.sh prints strings as they are).
export const evalText = () => "(async () => JSON.stringify(await (" + collectLive.toString() + ")(ß, " + contractOf.toString() + ")))()";

// Evidence as quick-deploy and quick-plan hand it over: the JSON text, or 'unavailable <reason>'. null for missing.
export function parseFormats(text) {
    const t = String(text ?? "").trim();
    if (t === "") return { evidence: null, reason: "no format evidence" };
    if (t.startsWith("unavailable")) return { evidence: null, reason: t.slice(11).trim() || "unavailable" };
    try {
        const evidence = JSON.parse(t);
        // A deployment whose cli.sh answers another value (an old CLI, a wrong eval) is not evidence.
        if (evidence?.version !== 1 || !Array.isArray(evidence.collections)) return { evidence: null, reason: "the deployment answered no format evidence" };
        return { evidence, reason: null };
    } catch (error) {
        return { evidence: null, reason: "format evidence is not JSON: " + error.message };
    }
}

const isEntryPoint = () => typeof process.argv[1] === "string" && fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(path.resolve(process.argv[1]));

if (isEntryPoint()) {
    if (process.argv[2] !== "--print-eval") {
        process.stderr.write("usage: format-evidence.mjs --print-eval\n");
        process.exit(2);
    }
    process.stdout.write(evalText() + "\n");
}
