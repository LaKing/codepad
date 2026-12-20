// @DOC The database part of a selftest observation: logical names of resources and tracked fixtures, and which of a test's own fixtures a read returned
//
// Raw ids, names of unregistered collections and counts of rows stay in memory until the test closes. What leaves is a logical
// name: `tracked:<resource>#<n>` is the n-th fixture that the test tracked in that resource (include/fixtures.mjs).
import { sourceSha256 } from "./observedInputs.mjs";

const READ_LIMIT = 5000;
// One UUID has two spellings, with and without dashes; every other id is compared as it is.
const sameId = (id) => (/^[0-9a-f]{8}-?([0-9a-f]{4}-?){3}[0-9a-f]{12}$/i.test(String(id)) ? String(id).replaceAll("-", "").toLowerCase() : String(id));

export const newData = () => ({ labels: new Map(), fixtures: [], trackers: new Map(), reads: [], writes: new Map() });

// `describe` is what the database layer pushed in (observation.mjs registerCollections), or null without one. `mark.gap` and
// `mark.taint` take (test, code).
export function createReads(describe, mark) {
    // Registered when the observation opened: a collection that a test defines later can have a random name.
    const registered = new Set(describe === null ? [] : describe.names());
    const databases = new Set([...registered].map((name) => name.slice(0, name.indexOf("/"))));

    // The logical name of one namespace in one test: the resource key of selftest-resources/v1 where it has one.
    function label(test, database, collection) {
        const { labels } = test.data;
        const name = database + "/" + (collection ?? "");
        if (labels.has(name)) return labels.get(name);
        const numbered = (prefix) => prefix + ([...labels.values()].filter((entry) => entry.resource.startsWith(prefix)).length + 1);
        const template = collection === null || registered.has(name) ? null : (describe?.template(database, collection) ?? null);
        let resource;
        if (registered.has(name)) resource = "format:" + name;
        else if (collection === null && databases.has(database)) resource = "database:" + database;
        else if (template !== null && registered.has(database + "/" + template)) resource = numbered("contextual:" + database + "/" + template + "#");
        else resource = numbered("scratch:");
        const entry = { resource, database, collection, versioned: /^(format|contextual):/.test(resource) };
        labels.set(name, entry);
        return entry;
    }

    function track(test, database, collection, id) {
        const entry = label(test, database, collection);
        const inResource = test.data.fixtures.filter((fixture) => fixture.entry === entry).length;
        const name = "tracked:" + entry.resource.replace(/^format:/, "") + "#" + (inResource + 1);
        test.data.fixtures.push({ name, entry, id: sameId(id), ordinal: test.data.fixtures.length + 1 });
    }

    // `trackers`: tracker → whether its last check finished. It is apart from `fixtures`: a test can owe the check of a fixture
    // that is not certainly its own.
    const owe = (test, tracker) => test.data.trackers.set(tracker, false);
    const verified = (test, tracker) => test.data.trackers.set(tracker, true);

    // The name of a resource outside a test. Only a lasting name can stand there: the numbers of label() count within one test.
    function nameOf(database, collection) {
        if (collection === null) return databases.has(database) ? "database:" + database : "unknown";
        return registered.has(database + "/" + collection) ? "format:" + database + "/" + collection : "unknown";
    }

    // One read. The database layer reports what it returned; a read it never ends stays without membership.
    function read(test, { database, collection, operation }) {
        if (test.data.reads.length >= READ_LIMIT) {
            mark.taint(test, "edge-limit");
            return null;
        }
        const entry = label(test, database, collection);
        const state = { entry, operation, before: test.data.fixtures.filter((fixture) => fixture.entry === entry), seen: new Set(), absence: "not-consumed", reason: null };
        test.data.reads.push(state);
        return {
            rows(ids) {
                for (const id of ids)
                    if (id === undefined || id === null) state.reason ??= "identity-hidden";
                    else state.seen.add(sameId(id));
            },
            // `absence`: true when every fixture that was not returned is proven absent from the result, else the reason.
            end: (absence) => (state.absence = absence),
            unavailable: (reason) => (state.reason ??= reason),
        };
    }

    function write(test, { database, collection, operation }) {
        const entry = label(test, database, collection);
        const key = entry.resource + "\0" + operation;
        const known = test.data.writes.get(key) ?? { entry, operation, count: 0 };
        known.count++;
        test.data.writes.set(key, known);
    }

    function membership(test, { entry, before, seen, absence, reason }) {
        if (reason !== null) return { present: null, absent: null, untracked: null, unavailable: reason };
        const present = test.data.fixtures.filter((fixture) => fixture.entry === entry && seen.has(fixture.id));
        const known = { present: present.map((fixture) => fixture.name), untracked: seen.size - new Set(present.map((fixture) => fixture.id)).size };
        if (absence !== true) return { ...known, absent: null, unavailable: absence };
        return { ...known, absent: before.filter((fixture) => !seen.has(fixture.id)).map((fixture) => fixture.name) };
    }

    // Marks what the test left behind. Called once, before the record is sealed.
    function close(test) {
        const { trackers, writes, fixtures } = test.data;
        for (const done of trackers.values()) if (!done) mark.taint(test, "fixtures-not-verified");
        for (const { entry } of writes.values()) if (!fixtures.some((fixture) => fixture.entry === entry)) mark.gap(test, "untracked-write");
    }

    async function versionOf(entry) {
        if (!entry.versioned) return { fingerprint: null, unavailable: "unregistered" };
        try {
            return await describe.version(entry.database, entry.collection);
        } catch {
            return { fingerprint: null, unavailable: "unreadable" };
        }
    }

    // The fields of the record. It runs after the observation closed, so its own reads are in no record.
    async function output(test) {
        const versions = new Map();
        for (const entry of test.data.labels.values()) versions.set(entry, await versionOf(entry));
        const source = test.source;
        const digest = source === null ? null : sourceSha256(test.module, test.file);
        const reads = new Map();
        for (const state of test.data.reads) {
            const line = { resource: state.entry.resource, operation: state.operation, membership: membership(test, state) };
            const key = JSON.stringify(line);
            if (reads.has(key)) reads.get(key).count++;
            else reads.set(key, { ...line, count: 1 });
        }
        const sorted = (map) => [...map].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, value]) => value);
        return {
            fixtures: test.data.fixtures.map(({ name, entry, ordinal }) => ({
                id: name,
                origin: { test: test.key, ordinal },
                version: { source, sourceSha256: digest, format: versions.get(entry).fingerprint },
                content: "unversioned",
            })),
            resources: sorted(new Map([...versions].map(([entry, version]) => [entry.resource, { resource: entry.resource, ...version }]))),
            reads: sorted(reads),
            writes: sorted(new Map([...test.data.writes].map(([key, { entry, operation, count }]) => [key, { resource: entry.resource, operation, count }]))),
        };
    }

    return { nameOf, track, owe, verified, read, write, close, output };
}
