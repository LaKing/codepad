// @DOC Reader of selftest-observation/v1 streams: finality, missing proof, the union of several runs and the additive merge with a static selftest-code-impact/v1 result.
//
// Nothing here narrows a selection or authorizes the reuse of a result. Guide with the schema: @boilerplate/documentation/selftest-observation.md.
import { GAPS, OBSERVATION_SCHEMA, statusOf, TAINTS, UNOBSERVED } from "../../@boilerplate-loaders/selftest/include/observationRecord.mjs";
import { codePointCompare } from "./release-receipt.mjs";
import { isDocOnly, ownerOf } from "./selftest-paths.mjs";

export { GAPS, OBSERVATION_SCHEMA, TAINTS, UNOBSERVED };
export const OBSERVED_IMPACT_SCHEMA = "selftest-observed-impact/v1";
const IMPACT_SCHEMA = "selftest-code-impact/v1";
const READER_TAINTS = new Set(["incomplete-stream", "invalid-stream"]);

// The records that this reader took from a final stream. A copy or a hand-made record is not one of them.
const trusted = new WeakSet();

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isCount = (value) => Number.isInteger(value) && value > 0;
const isCodeList = (list, known) =>
    Array.isArray(list) && list.every((entry) => isObject(entry) && Object.hasOwn(known, entry.code) && !READER_TAINTS.has(entry.code) && isCount(entry.count));

const isCall = ({ kind, target, count, sites }) => typeof kind === "string" && typeof target === "string" && isCount(count) && Array.isArray(sites);

// A call that belongs to nobody has a code of the tables and names the records that got it.
const isUnattributed = (line, ids) =>
    isCall(line) &&
    isCodeList([line], { ...GAPS, ...TAINTS }) &&
    Array.isArray(line.tests) &&
    line.tests.every((test) => isObject(test) && ids.has(test.id) && isCount(test.count));

function recordProblem(record, runId, ids) {
    if (typeof record.id !== "string" || !record.id.startsWith(runId + "/") || ids.has(record.id)) return "a record has no id of its own in this run";
    if (typeof record.key !== "string" || !(record.source === null || typeof record.source === "string")) return "a record names no test";
    for (const name of ["edges", "fixtures", "resources", "reads", "writes"])
        if (!Array.isArray(record[name]) || !record[name].every(isObject)) return "a record has no list of " + name;
    if (!record.edges.every(isCall)) return "a record has an edge without a kind, a target, a count or sites";
    if (!isCodeList(record.gaps, GAPS) || !isCodeList(record.taints, TAINTS)) return "a record has an unknown gap or taint";
    // A class that the writer dropped would never be asked for, so a short list is an error and not a better record.
    if (!Array.isArray(record.unobserved) || !UNOBSERVED.every((name) => record.unobserved.includes(name))) return "a record does not list each unobserved class";
    return record.status === statusOf(record) ? null : "the status of a record does not follow from its gaps and taints";
}

function parse(text) {
    const lines = String(text).split("\n");
    const cut = lines.pop() !== ""; // the writer ends each line, so a rest without an end was cut
    const records = [];
    const unattributed = [];
    const ids = new Set();
    let run = null;
    let ended = false;
    const answer = (code, reason) => ({ code, reason, run, records, unattributed });
    for (const source of lines) {
        let line;
        try {
            line = JSON.parse(source);
        } catch {
            return answer("invalid-stream", "a line is not JSON");
        }
        if (ended) return answer("invalid-stream", "a line follows the end of the stream");
        if (!isObject(line)) return answer("invalid-stream", "a line is not an object");
        if (run === null) {
            if (line.line !== "run" || line.schema !== OBSERVATION_SCHEMA || typeof line.id !== "string" || !isObject(line.attempt))
                return answer("invalid-stream", "the first line is no " + OBSERVATION_SCHEMA + " run line");
            run = line;
        } else if (line.line === "observation" && unattributed.length === 0) {
            const problem = recordProblem(line, run.id, ids);
            if (problem !== null) return answer("invalid-stream", problem);
            ids.add(line.id);
            records.push({ ...line, application: run.application, thread: run.thread, attempt: run.attempt });
        } else if (line.line === "unattributed") {
            if (!isUnattributed(line, ids)) return answer("invalid-stream", "a call that belongs to nobody has no code, no target, no count or an unknown record");
            unattributed.push({ ...line, thread: run.thread, calledThread: line.thread });
        } else if (line.line === "end" && line.id === run.id) {
            if (line.records !== records.length || line.unattributed !== unattributed.length)
                return answer("invalid-stream", "the number of records or of unattributed calls is not the number in the end line");
            ended = true;
        } else return answer("invalid-stream", "a line has an unknown kind, a wrong place or another run");
    }
    if (cut) return answer(ended ? "invalid-stream" : "incomplete-stream", ended ? "a line follows the end of the stream" : "the last line was cut");
    return ended ? answer(null, null) : answer("incomplete-stream", "the stream has no end line");
}

// Reads one stream. Returns { final, reason, run, records, unattributed }: `final` is true when the stream is whole, and no record
// of it can change later. `unattributed` holds the calls that belong to nobody; the codes of the records that they flagged keep
// those uncertain. Each record also has the application, thread and attempt of its run. The records of a stream that is not final
// are those before the fault, each with the taint `incomplete-stream` or `invalid-stream`: they can only widen a selection.
export function readObservations(text) {
    const { code, reason, run, records, unattributed } = parse(text);
    if (code === null) {
        for (const record of records) trusted.add(record);
        return { final: true, reason: null, run, records, unattributed };
    }
    const tainted = records.map((record) => ({ ...record, status: "tainted", taints: [...record.taints, { code, count: 1 }] }));
    return { final: false, reason: code + ": " + reason, run, records: tainted, unattributed };
}

// Whether the supported instrumentation saw the whole test. It says nothing about the classes in `unobserved`.
export const isInstrumentationComplete = (record) => trusted.has(record) && record.status === "complete";

// What still has no independent proof, as a sorted list of codes. A list that is not empty means: do not reuse a result.
// `provenClasses` holds what the caller has proven in another way: a whole entry, or the class before its first colon. What the
// record could not hold (`observation`, `gap:…`, `taint:…`) has no other proof and stays.
export function missingProof(record, provenClasses = []) {
    if (record === null || record === undefined) return ["observation"];
    const proven = new Set(provenClasses);
    const lasting = [...record.gaps.map(({ code }) => "gap:" + code), ...record.taints.map(({ code }) => "taint:" + code), ...(trusted.has(record) ? [] : ["observation"])];
    const provable = [
        ...record.unobserved,
        // A name that resolved to nothing: a file that another tree adds can answer it.
        ...record.edges.filter(({ target }) => target.startsWith("unresolved:")).map(({ kind, target }) => "absent-target:" + kind + ":" + target),
        ...record.fixtures.map(({ id }) => "fixture-content:" + id),
        ...record.fixtures.filter(({ version }) => !version?.sourceSha256).map(({ id }) => "version:" + id),
        ...record.resources.filter(({ fingerprint }) => !fingerprint).map(({ resource }) => "version:" + resource),
        ...record.reads.filter(({ membership }) => membership?.unavailable !== undefined || membership?.absent === null).map(({ resource }) => "membership:" + resource),
        ...record.reads.filter(({ membership }) => membership?.untracked !== 0).map(({ resource }) => "untracked-rows:" + resource),
    ].filter((entry) => !proven.has(entry) && !proven.has(entry.split(":")[0]));
    return [...new Set([...lasting, ...provable])].sort(codePointCompare);
}

const testId = ({ thread, key }) => thread + "\0" + key;
const byTest = (a, b) => codePointCompare(testId(a), testId(b));

// The dependencies that any of the given records holds, one entry for each thread and test. One run can take another branch
// than the next one, so the union grows with each run and is never proof that a dependency is absent.
export function unionObservations(records) {
    const tests = new Map();
    for (const record of records) {
        const { thread, key } = record;
        const test = tests.get(testId(record)) ?? { thread, key, records: 0, statuses: new Set(), codes: new Set(), edges: new Map(), resources: new Set() };
        tests.set(testId(record), test);
        test.records++;
        test.statuses.add(record.status);
        for (const { code } of [...record.gaps, ...record.taints]) test.codes.add(code);
        for (const { resource } of record.resources) test.resources.add(resource);
        for (const { count, sites, ...edge } of record.edges) {
            const id = JSON.stringify(edge);
            const known = test.edges.get(id) ?? { ...edge, count: 0, records: 0, sites: new Set() };
            test.edges.set(id, known);
            known.count += count;
            known.records++;
            for (const site of sites) known.sites.add(site);
        }
    }
    const worst = (statuses) => ["tainted", "partial", "complete"].find((status) => statuses.has(status));
    return [...tests.values()].sort(byTest).map(({ thread, key, records: count, statuses, codes, edges, resources }) => ({
        thread,
        key,
        records: count,
        status: worst(statuses),
        codes: [...codes].sort(codePointCompare),
        edges: [...edges].sort(([a], [b]) => codePointCompare(a, b)).map(([, edge]) => ({ ...edge, sites: [...edge.sites].sort(codePointCompare) })),
        resources: [...resources].sort(codePointCompare),
    }));
}

const isModuleFile = (file) => /^[^/]+-(general|loaders|modules)\/[^/]+\/./.test(file);
const isTestCode = (file) => /^selftest(@|$)/.test(file.split("/")[2] ?? "");
const moduleOf = (path) => path.split("/").slice(0, 2).join("/");

// Where the observed calls of one test meet the change: { code, file, edge }, the most direct case first, or null.
function meeting({ edges }, changed, changedModules, onPath) {
    const touched = edges.flatMap((edge) => [edge.target, ...edge.sites.map((site) => site.replace(/:\d+$/, ""))].map((file) => ({ file, edge })));
    for (const [code, holds] of [
        ["observed-changed-file", ({ file }) => changed.has(file)],
        ["observed-changed-module", ({ file }) => changedModules.has(moduleOf(file)) && !isTestCode(file)],
        ["observed-impact-path", ({ file }) => onPath.has(file)],
    ]) {
        const found = touched.find(holds);
        if (found !== undefined) return { code, ...found };
    }
    return null;
}

const REASONS = {
    "observed-changed-file": "it was observed to reach the changed file ",
    "observed-changed-module": "it was observed to reach a module that changed, through ",
    "observed-impact-path": "it was observed to reach a file on a static impact path, ",
};

const MALFORMED = Object.freeze({ code: "malformed-static-uncertainties", scope: "full", reason: "the uncertainties of the static result are no list of entries with a code" });
// The optional `uncertainties` of a static document, unchanged. What cannot be read adds an entry: it must not look like none.
export function staticUncertainties({ uncertainties: given = [] }) {
    const entries = Array.isArray(given) ? given.filter((entry) => isObject(entry) && typeof entry.code === "string" && entry.code !== "") : [];
    return Array.isArray(given) && entries.length === given.length ? entries : [...entries, MALFORMED];
}

// Adds to a static result the tests that were observed to reach the change. `impact`: a selftest-code-impact/v1 document,
// `observations`: records of readObservations, of any number of runs, `changes`: those of the selftest-diff/v1 document,
// `inventory`: the selftest-inventory/v1 document. Static entries, fallbacks and uncertainties stay as they are and the mode only
// widens. Each other field of the static document, known here or not, is in `staticResult`. What the records cannot show follows
// the static uncertainties, one entry for each registered test that nothing selected.
export function mergeObservedImpact({ impact, observations, changes, inventory }) {
    const known = impact?.schema === IMPACT_SCHEMA && Array.isArray(impact.selected) && Array.isArray(impact.fallbacks) && ["empty", "bounded", "full"].includes(impact.mode);
    const unknown = { selected: [], fallbacks: [{ code: "unknown-impact-schema", reason: "the static result is no " + IMPACT_SCHEMA + " document", path: [] }] };
    const { selected: chosen, fallbacks: causes, ...staticResult } = known ? impact : unknown;
    const given = staticUncertainties(staticResult);
    const fallbacks = given.includes(MALFORMED) ? [...causes, { code: MALFORMED.code, reason: MALFORMED.reason, path: [] }] : causes;
    const selected = [...chosen];
    const taken = new Set(selected.map(testId));
    const changed = new Set((changes ?? []).flatMap(({ path, oldPath }) => [path, oldPath]).filter((file) => typeof file === "string" && !isDocOnly(file)));
    const changedModules = new Set([...changed].filter((file) => ownerOf(file).kind === "module" && !isTestCode(file)).map(moduleOf));
    const onPath = new Set(selected.flatMap((entry) => entry.path.map(({ node }) => node)).filter((node) => isModuleFile(node) && !isTestCode(node)));
    const observed = new Map(unionObservations(observations ?? []).map((test) => [testId(test), test]));

    const uncertainties = [];
    let [added, registered] = [0, 0];
    for (const [thread, { tests }] of Object.entries(inventory?.threads ?? {})) {
        for (const [key, { module, source }] of Object.entries(tests ?? {})) {
            registered++;
            const id = testId({ thread, key });
            const test = observed.get(id);
            observed.delete(id);
            if (taken.has(id)) continue;
            const found = test === undefined ? null : meeting(test, changed, changedModules, onPath);
            if (found !== null) {
                const path = [
                    { node: found.file, edge: found.code === "observed-changed-file" ? "changed" : found.code },
                    { node: thread + ":" + key, edge: "observed:" + found.edge.kind },
                ];
                selected.push({ thread, key, module, source, reasonCode: found.code, reason: "selftest " + key + ": " + REASONS[found.code] + found.file, path });
                added++;
            } else if (test === undefined) uncertainties.push({ code: "missing-observation", thread, key, reason: "no record of this test was given" });
            else if (test.status === "complete")
                uncertainties.push({ code: "observed-closure-unknown", thread, key, reason: "the record holds no dependency of the files that the test reached" });
            else uncertainties.push({ code: test.status + "-observation", thread, key, reason: "the record is not a whole trace: " + test.codes.join(", ") });
        }
    }
    for (const { thread, key } of observed.values()) uncertainties.push({ code: "unregistered-observation", thread, key, reason: "the inventory has no such test" });

    return {
        schema: OBSERVED_IMPACT_SCHEMA,
        staticSchema: known ? IMPACT_SCHEMA : null,
        analyzerVersion: known ? impact.analyzerVersion : null,
        staticResult: known ? staticResult : null,
        mode: fallbacks.length > 0 || !known ? "full" : selected.length > 0 && impact.mode === "empty" ? "bounded" : impact.mode,
        fallbacks,
        selected: selected.sort(byTest),
        uncertainties: [...given, ...uncertainties.sort(byTest)],
        authorizesReuse: false,
        summary: {
            totalRegistered: registered,
            selectedCount: selected.length,
            staticCount: selected.length - added,
            observedCount: added,
            fallbackCount: fallbacks.length,
            uncertaintyCount: given.length + uncertainties.length,
        },
    };
}
