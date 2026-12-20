// @DOC Maps format, contextual-template, reference, seed/UI-override, fixture, permission, config and query changes to affected selftests with propagation paths.
import { codePointCompare, own } from "./release-receipt.mjs";
import { createResourceReaders } from "./selftest-resource-readers.mjs";
import { diffResourceSnapshots, documentResource } from "./selftest-resources.mjs";

export const RESOURCE_IMPACT_SCHEMA = "selftest-resource-impact/v1";

const VALIDATION_OR_MIGRATION_TEST = /(format|schema|validat|migrat|integrit|collection|seed|permission|acl|auth|config)/i;
const PERMISSION_TEST = /(permission|acl|auth|role|access)/i;
// The kinds that change the effective definition of a collection, so its contextual instances and referrers too.
const DEFINITION_KINDS = new Set(["format", "stored", "seed"]);

// Whether a stored, UI-edited definition wins over this seed. A seed for every database loses only where each database
// that has the collection has it from a stored definition.
function isShadowed({ database, collection }, resources) {
    if (database !== null) return own(resources, "stored:" + database + "/" + collection) !== undefined;
    const formats = Object.values(resources).filter((r) => r.kind === "format" && r.collection === collection);
    return formats.length > 0 && formats.every((r) => r.source === "stored");
}

// The collection and the templates it inherits from: code reads an instance through its template, so the readers of the
// template are the readers of the instance. Both sides count, because the template can be what changed.
function withTemplates(entry, sides) {
    const names = new Set([entry.collection].filter(Boolean));
    if (entry.template) names.add(entry.template.split("/").pop());
    for (const name of names)
        for (const resources of sides) for (const r of Object.values(resources)) if (r.kind === "contextual" && r.collection === name) names.add(r.template.split("/").pop());
    return names;
}

// Maps resource changes (plus config/seed/fixture source diffs) to affected selftests with propagation paths.
export function computeResourceImpact({ diff = null, baselineResources = null, candidateResources = null, inventory, candidateGraph = null }) {
    const { events, uncertainties, before, after } = diffResourceSnapshots({ baseline: baselineResources, candidate: candidateResources });
    const fallbacks = [...uncertainties.map((u) => ({ code: u.code, reason: u.reason, path: [] }))];
    const selectedMap = new Map();
    const defaultDb = candidateResources?.defaultDatabase ?? baselineResources?.defaultDatabase ?? "default";

    // Include source-tree config/seed/fixture diffs even when no live resource snapshot was supplied. A renamed file
    // changes the collection of both of its names.
    const known = new Set(events.map((ev) => ev.key));
    for (const ch of diff?.changes ?? []) {
        for (const p of new Set([ch.path, ch.oldPath].filter(Boolean))) {
            const entry = p.startsWith("config/") ? { key: "config:" + p.slice("config/".length), kind: "config", path: p } : documentResource(p, defaultDb);
            if (entry === null || known.has(entry.key)) continue;
            known.add(entry.key);
            events.push({ key: entry.key, kind: entry.kind, change: ch.kind, entry, reason: entry.kind + " file " + p + " " + ch.kind });
        }
    }
    // A stored, UI-edited definition wins over its seed: the seed edit is reported, but changes no active format. It then
    // reaches only the tests that read the file itself.
    for (const ev of events) {
        if (ev.kind !== "seed" || !isShadowed(ev.entry, after)) continue;
        ev.change = "seed-under-stored-definition";
        ev.reason += "; the stored definition stays active";
    }
    const active = events.filter((ev) => ev.change !== "seed-under-stored-definition");

    // Propagate contextual template changes to instances, and removed/changed formats to referencing formats.
    const extraEvents = new Map();
    const allRes = { ...before, ...after };
    for (const ev of active) {
        if (!DEFINITION_KINDS.has(ev.kind)) continue;
        const { database, collection } = ev.entry;
        const targetId = database + "/" + collection;
        const isTarget = (id) => (database === null ? id.endsWith("/" + collection) : id === targetId);
        for (const [k, r] of Object.entries(allRes)) {
            if (extraEvents.has(k + "\0" + targetId)) continue;
            if (r.kind === "contextual" && isTarget(r.template)) {
                const reason = "contextual instance " + k + " inherits changed template " + ev.key;
                extraEvents.set(k + "\0" + targetId, { key: k, kind: "contextual", change: "template-changed", entry: r, reason, via: ev.key });
            }
            if (r.kind === "format" && r.references.some(isTarget)) {
                const reason = "format " + k + " references " + ev.change + " format " + ev.key;
                extraEvents.set(k + "\0" + targetId, { key: k, kind: "format", change: "referenced-format-changed", entry: r, reason, via: ev.key });
            }
        }
    }

    const readers = createResourceReaders({ inventory, graph: candidateGraph });
    const { tests, testNode } = readers;
    const addSelected = (rec, reasonCode, reason, depPath) => {
        const id = rec.thread + "\0" + rec.key;
        if (!selectedMap.has(id)) selectedMap.set(id, { ...rec, reasonCode, reason, path: depPath });
    };

    const allEvents = [...events, ...extraEvents.values()];
    for (const ev of allEvents) {
        const basePath = [...(ev.via ? [{ node: ev.via, edge: "resource-change" }] : []), { node: ev.key, edge: ev.change }];
        if (ev.change === "volatile") {
            fallbacks.push({ code: "volatile-resource", reason: ev.key + ": " + ev.reason, path: basePath });
            continue;
        }
        const select = (rec, edges, note = null) => addSelected(rec, "resource-" + ev.kind, ev.reason + (note ? "; " + note : ""), [...basePath, ...edges]);
        const shadowed = ev.change === "seed-under-stored-definition";
        let bounded = shadowed;
        if (DEFINITION_KINDS.has(ev.kind) || ev.kind === "contextual" || ev.kind === "query" || ev.kind === "fixture") {
            const names = shadowed ? new Set() : withTemplates(ev.entry, [before, after]);
            const found =
                ev.kind === "fixture" ? readers.ofFixture(ev.entry.path, names) : ev.kind === "seed" ? readers.ofSeed(ev.entry.path, names) : readers.ofCollections(names);
            for (const { rec, edges, note, established } of found) {
                if (established) bounded = true;
                select(rec, edges, note);
            }
            const coll = ev.entry.collection;
            for (const rec of ev.kind === "query" || ev.kind === "fixture" || shadowed || !coll ? [] : tests) {
                const named = VALIDATION_OR_MIGRATION_TEST.test(rec.key) && (rec.module === coll || rec.key.includes(coll));
                if (named && readers.unproven(rec)) select(rec, [testNode(rec, "validation-test")]);
            }
        } else if (ev.kind === "permission") {
            for (const rec of tests) {
                if (rec.module === ev.entry.scope) bounded = true;
                if (rec.module === ev.entry.scope || PERMISSION_TEST.test(rec.key)) select(rec, [testNode(rec, "permission-consumer")]);
            }
        } else if (ev.kind === "ref") bounded = true; // The format that holds the reference has its own event.
        // No contract names the readers of a config file or an environment value, and no test reaches a site of these collections.
        if (!bounded) fallbacks.push({ code: "unbounded-" + ev.kind + "-change", reason: ev.reason + "; it has no bounded test mapping", path: basePath });
    }

    const selected = [...selectedMap.values()].sort((a, b) => codePointCompare(a.thread + "\0" + a.key, b.thread + "\0" + b.key));
    const mode = fallbacks.length > 0 ? "full" : selected.length === 0 ? "empty" : "bounded";
    return { schema: RESOURCE_IMPACT_SCHEMA, mode, events: allEvents, fallbacks, selected };
}
