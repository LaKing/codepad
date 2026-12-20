// @DOC The shrink-only allow-list ratchet of check-relative-imports.mjs: reading a list, its census digest, and judging one list against its CEILING and CENSUS.
//
// check-relative-imports.mjs re-exports censusDigest and readAllowList, which the other ratcheted checkers import
// from it (check-include-imports, -raw-driver-access, -module-md-headings, -service-factory-imposes,
// -optional-dependencies); each of those still judges its own list itself.

import fs from "node:fs";
import { createHash } from "node:crypto";

export function censusDigest(entry) {
    return createHash("sha256").update(entry).digest("hex").slice(0, 12);
}

// Entries are "<file> <specifier>" (computed: "<file> import(<target>)", "<file> unvetted <source>"), not
// file:line, so an edit above an import does not invalidate its entry. A repeated pair is listed once per import.
export function readAllowList(file) {
    return fs
        .readFileSync(file, "utf8")
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line !== "" && !line.startsWith("#"));
}

// One list against its census and ceiling: { rest, added, stale, out }. items carry a key; an item whose key an
// entry names is listed. Counted per digest and per key, so a second copy of an entry is new (outside the
// census) and a second import with the same key needs its own entry. checker names the file holding the ceiling.
export function ratchet(entries, items, { ceilingName, ceiling, census, checker }) {
    const pending = new Map();
    for (const entry of entries) pending.set(entry, (pending.get(entry) ?? 0) + 1);
    const rest = items.filter((item) => {
        const left = pending.get(item.key) ?? 0;
        if (left > 0) pending.set(item.key, left - 1);
        return left <= 0;
    });
    const stale = [...pending].flatMap(([entry, left]) => Array(left).fill(entry));
    const pool = new Map();
    for (const digest of census) pool.set(digest, (pool.get(digest) ?? 0) + 1);
    const added = entries.filter((entry) => {
        const left = pool.get(censusDigest(entry)) ?? 0;
        pool.set(censusDigest(entry), left - 1);
        return left <= 0;
    });
    const out = added.map((entry) => "allow-list entry outside the frozen census (the list may only shrink; fix the import instead): " + entry);
    out.push(...stale.map((entry) => "stale allow-list entry (no such import any more; remove it and lower " + ceilingName + "): " + entry));
    if (entries.length > ceiling) out.push("allow-list grew: " + entries.length + " entries over " + ceilingName + " " + ceiling + " — it may only shrink; fix the import instead");
    if (entries.length < ceiling && stale.length === 0) out.push("allow-list shrank to " + entries.length + ": lower " + ceilingName + " in " + checker + " to match");
    return { rest, added, stale, out };
}
