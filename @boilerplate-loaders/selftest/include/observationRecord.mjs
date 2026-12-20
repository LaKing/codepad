// @DOC The selftest-observation/v1 contract: its codes with their effect on the status, the classes that no seam sees, and the lines that are written for a test and for a call that belongs to nobody
//
// @boilerplate/tooling/selftest-observation.mjs imports the tables, so the writer and the reader have one list. Nothing here
// reads ß. Guide: @boilerplate/documentation/selftest-observation.md.

export const OBSERVATION_SCHEMA = "selftest-observation/v1";

// A gap makes a record `partial`: something happened that the record does not hold.
export const GAPS = Object.freeze({
    "unattributed-calls": "a call without a certain owner ran while the test was open, or after the last test ended, or named the test in one carrier only",
    "context-conflict": "the two context carriers named two different tests",
    "foreign-listener": "a dispatch ran a listener that another test registered; its calls belong to no test",
    "nested-run": "the test ran another selftest registry, whose calls belong to no test of this run",
    "cross-thread": "the test called another thread; what that thread did is not in the record",
    "untracked-write": "the test wrote to a resource in which it tracked no fixture",
    "shared-process": "another test body ran in this process before the observation closed, so shared memory can carry its state",
    "external:file": "an asynchronous file operation",
    "external:network": "a socket, a server, a name lookup or an HTTP request",
    "external:process": "a child process or a pipe to one",
    "external:stream": "an asynchronous write to an open stream",
    "external:worker": "a worker thread or a message port",
});

// A taint makes a record `tainted`: the trace is not a reliable account of the test.
export const TAINTS = Object.freeze({
    "timed-out": "the test exceeded its deadline",
    orphaned: "the body still ran when the observation closed",
    "late-work": "work of the test ran or made a call after the test had ended",
    "outstanding-work": "a timer, promise, handle or listener of the test was still open when the observation closed",
    "test-failed": "the test failed, so it can have stopped before its other calls",
    skipped: "the test skipped itself, so its calls are not those of a full execution",
    "fixtures-not-verified": "the removal of fixtures that the test tracked, or can have tracked, was not verified",
    "fixture-cleanup-failed": "a sweep or the verification of fixtures reported a failure",
    "edge-limit": "the test made more different calls or reads than the record holds",
    "observer-error": "the observation itself failed",
    // Only the reader gives these two.
    "incomplete-stream": "the stream has no valid end, so the run can have stopped",
    "invalid-stream": "the stream breaks a rule of the schema",
});

// Inputs that leave no trace at any seam. Every record lists them, so a consumer must prove them in another way.
export const UNOBSERVED = Object.freeze([
    "factory-call",
    "module-export",
    "relative-import",
    "direct-hook-dispatch",
    "shared-state",
    "file-read",
    "environment",
    "config",
    "clock",
    "random",
    "process-sync",
]);

export const statusOf = ({ gaps, taints }) => (taints.length > 0 ? "tainted" : gaps.length > 0 ? "partial" : "complete");

const byText = (key) => (a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
const codes = (counts) => [...counts].map(([code, count]) => ({ code, count })).sort(byText((entry) => entry.code));

const callFields = ({ kind, target, name, thread, count, sites }) => ({
    kind,
    target,
    ...(name === undefined ? {} : { name }),
    ...(thread === undefined ? {} : { thread }),
    count,
    sites: [...sites].sort(),
});
const callOrder = byText((call) => [call.code, call.kind, call.target, call.name, call.thread].join("\0"));

// One line for each different call that belongs to nobody. Decision: these are lines of the run and not fields of a record, so no
// reader can take one for a call of the test. `tests`: the records that got `code` for it, and how often.
export const unattributedLines = (calls) =>
    [...calls.values()]
        .sort(callOrder)
        .map((call) => ({ line: "unattributed", code: call.code, ...callFields(call), tests: [...call.tests].map(([id, count]) => ({ id, count })).sort(byText(({ id }) => id)) }));

// `state` is the account's record of one test (observationAccount.mjs), `data` its database part as observationReads.mjs
// names it. The result holds names, counts and digests only.
export function recordLine(state, data) {
    const gaps = codes(state.gaps);
    const taints = codes(state.taints).map((entry) => (entry.code === "outstanding-work" ? { ...entry, open: Object.fromEntries([...state.left].sort()) } : entry));
    return {
        line: "observation",
        id: state.id,
        key: state.key,
        source: state.source,
        status: statusOf({ gaps, taints }),
        process: state.process,
        edges: [...state.edges.values()].sort(callOrder).map(callFields),
        ...data,
        gaps,
        taints,
        unobserved: [...UNOBSERVED],
    };
}
