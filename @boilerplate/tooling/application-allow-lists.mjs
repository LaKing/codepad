// @DOC An application's own allow-list for a ratcheted offline check: <gate>.allow.txt at a scanned root, with its own CEILING and CENSUS, covering only that root's non-framework collections.
//
// The ratcheted checks (check-service-factory-imposes, -include-imports, -relative-imports, -optional-dependencies,
// -module-md-headings, -raw-driver-access, -aid-parity) keep the framework's list beside themselves with CEILING and CENSUS as
// constants in framework source. An application cannot edit those, so its own known violations live here, in a file
// its repository owns: the same entry form as the framework list, plus one `CEILING <n>` line and one
// `CENSUS <12 hex>` line per entry (the first 12 hex digits of the entry's SHA-256). The ratchet is the framework's:
// the list may only shrink, a new entry is outside the census, a fixed one is stale and lowers CEILING.
//
// Ownership is module-dirs-allow.mjs's: a collection named by framework-collections.txt is the framework's. An entry
// whose site lies in a framework collection, or under another scanned root, is refused and suppresses nothing, so the
// site stays reported and the check fails: a framework site is fixed or listed in the framework, never per
// application. With no such file at any root nothing here runs and framework-collections.txt is not even read.
//
// Mechanism: each checker passes its still-unlisted violations (after its framework list) through
// applyApplicationLists; only `failures` count towards its verdict, `info` is printed after the verdict is taken.

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { COLLECTIONS_FILE, readFrameworkCollections } from "./module-dirs-allow.mjs";

const COLLECTION = /^[^\s/]+-(?:general|loaders|modules)$/;
const DIGEST = /^[0-9a-f]{12}$/;

// The census digest of check-relative-imports.mjs (censusDigest), restated: importing it would close an import cycle.
const digestOf = (entry) => createHash("sha256").update(entry).digest("hex").slice(0, 12);

// Pitfall: CEILING and CENSUS are reserved words; an entry cannot start with either.
function parseList(file, text, root, framework, failures) {
    const list = { file, root: path.resolve(root), framework, ceiling: null, census: [], entries: [] };
    for (const [index, raw] of text.split("\n").entries()) {
        const line = raw.trim();
        if (line === "" || line.startsWith("#")) continue;
        const at = "could not read " + file + ":" + (index + 1) + ": ";
        const [word, value, extra] = line.split(/\s+/);
        if (word === "CEILING") {
            if (list.ceiling !== null || !/^\d+$/.test(value ?? "") || extra !== undefined) failures.push(at + "CEILING is one non-negative integer, given once");
            else list.ceiling = Number(value);
        } else if (word === "CENSUS") {
            if (!DIGEST.test(value ?? "") || extra !== undefined) failures.push(at + "CENSUS is followed by one 12-hex-digit digest");
            else list.census.push(value);
        } else list.entries.push({ entry: line, line: index + 1 });
    }
    if (list.ceiling === null) failures.push("could not read " + file + ": it has no CEILING line");
    return list;
}

// { lists, failures }: one list per root holding <gate>.allow.txt. A failure means the tree could not be vetted.
export function readApplicationLists(gate, roots) {
    const lists = [];
    const failures = [];
    let framework = null;
    for (const root of roots) {
        const file = path.join(root, gate + ".allow.txt");
        let text;
        try {
            text = fs.readFileSync(file, "utf8");
        } catch (error) {
            if (error.code !== "ENOENT") failures.push("could not read " + file + ": " + (error.code ?? error.message));
            continue;
        }
        try {
            framework ??= readFrameworkCollections();
        } catch (error) {
            failures.push("could not read " + COLLECTIONS_FILE + ": " + (error.code ?? error.message));
            return { lists: [], failures };
        }
        lists.push(parseList(file, text, root, framework, failures));
    }
    return { lists, failures };
}

// The CLI's answer to an unreadable application list: exit 2, as for any tree the check cannot vet.
export function exitIfUnreadable(gate, failures) {
    if (failures.length === 0) return;
    for (const failure of failures) process.stderr.write(failure + "\n");
    process.stderr.write(gate + ": the tree could not be vetted — this is not a pass\n");
    process.exit(2);
}

// Ownership is read from a violation's own site, never parsed out of an entry: an entry's first token need not be a
// whole module name (a directory name may hold a space). pathOwner reads the root-relative file path (`rel`) of a
// path-keyed violation, moduleOwner the exact module name (`module`) of a module-keyed one.
export const pathOwner = (root) => (violation) => {
    const first = violation.rel.split("/")[0];
    return COLLECTION.test(first) ? { root: path.resolve(root), collection: first } : null;
};

export const moduleOwner = (modules) => (violation) => {
    const info = modules.get(violation.module);
    return info === undefined ? null : { root: path.dirname(path.dirname(path.resolve(info.dir))), collection: info.collection };
};

// multiset: each entry line covers one violation (relative-imports, include-imports); otherwise an entry covers
// every violation with its key, as the checker's framework list does. An entry whose key matches any site that is
// not this list's own (a framework collection, another root, or an owner that cannot be resolved) is refused whole
// and suppresses nothing. A framework site the framework list already accepts is not among `unlisted`, so an entry
// naming only such a site matches nothing and fails as stale.
export function applyApplicationLists(gate, lists, unlisted, { keyOf, ownerOf, multiset = false }) {
    const failures = [];
    const info = [];
    let remaining = unlisted;
    for (const list of lists) {
        const before = failures.length;
        const at = (item) => list.file + ":" + item.line + " ";
        const byKey = new Map();
        for (const item of list.entries) byKey.set(item.entry, [...(byKey.get(item.entry) ?? []), item]);
        const refused = new Set();
        for (const violation of remaining) {
            const owner = ownerOf(violation);
            if (owner !== null && owner.root === list.root && !list.framework.has(owner.collection)) continue;
            for (const item of byKey.get(keyOf(violation)) ?? []) {
                if (refused.has(item)) continue;
                refused.add(item);
                const why = ", which is not this application's: refused (an application list covers only its own root's non-framework collections)";
                failures.push(at(item) + "application allow-list entry " + item.entry + " names a site in " + (owner?.collection ?? "an unresolved module") + why);
            }
        }
        const used = new Set(refused);
        remaining = remaining.filter((violation) => {
            const items = (byKey.get(keyOf(violation)) ?? []).filter((item) => !refused.has(item));
            if (items.length === 0) return true;
            const free = multiset ? items.find((item) => !used.has(item)) : items[0];
            if (!multiset) for (const item of items) used.add(item);
            if (free === undefined) return true;
            used.add(free);
            return false;
        });
        // Counted per digest, so a second copy of a census entry is new as well.
        const census = new Map();
        for (const digest of list.census) census.set(digest, (census.get(digest) ?? 0) + 1);
        for (const item of list.entries) {
            const left = census.get(digestOf(item.entry)) ?? 0;
            census.set(digestOf(item.entry), left - 1);
            if (left <= 0) failures.push(at(item) + "application allow-list entry outside its CENSUS (the list may only shrink; fix the site instead): " + item.entry);
        }
        const stale = [...byKey.values()].flat().filter((item) => !used.has(item));
        for (const item of stale)
            failures.push(at(item) + "stale application allow-list entry (no such site any more; remove it and its CENSUS line, and lower CEILING): " + item.entry);
        const count = list.entries.length;
        if (count > list.ceiling) failures.push(list.file + ": application allow-list grew: " + count + " entries over CEILING " + list.ceiling + " — it may only shrink");
        if (count < list.ceiling && stale.length === 0) failures.push(list.file + ": application allow-list shrank to " + count + ": lower its CEILING to match");
        if (failures.length === before) info.push(gate + " application list " + list.file + ": " + count + " entries of CEILING " + list.ceiling);
    }
    return { unlisted: remaining, failures, info };
}
