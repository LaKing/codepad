// @DOC The calls that a selftest observation counts: each different call once, with its call sites, for one test or for nobody
import { callSite } from "./observedInputs.mjs";

const EDGE_LIMIT = 5000;
const SITE_LIMIT = 8; // of one target; finding a call site is the dearest part of a call
const SITE_SAMPLES = 32;

// Counts `call` { kind, target, name?, thread?, code? } in `calls`. Returns false when it is a new one and `calls` is full.
export function countCall(calls, call, limit = EDGE_LIMIT) {
    const key = [call.code, call.kind, call.target, call.name, call.thread].join("\0");
    let entry = calls.get(key);
    if (entry === undefined) {
        if (calls.size >= limit) return false;
        entry = { ...call, count: 0, sites: new Set() };
        calls.set(key, entry);
    }
    if (entry.count++ < SITE_SAMPLES && entry.sites.size < SITE_LIMIT) entry.sites.add(callSite());
    return entry;
}

// Counts a call that belongs to nobody. `tests`: those that got the code for it, which is not a statement that they made it.
// A full list still counts the call, without its name.
export function countUnattributed(calls, code, call, tests) {
    const entry = countCall(calls, { code, ...call }) || countCall(calls, { code, kind: call.kind, target: "unknown" }, Infinity);
    entry.tests ??= new Map();
    for (const { id } of tests) entry.tests.set(id, (entry.tests.get(id) ?? 0) + 1);
}
