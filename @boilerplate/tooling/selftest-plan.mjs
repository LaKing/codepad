// @DOC Versioned plan of an affected selftest run (selftest-plan/v2): which modules a change puts under check, which of their tests run on which thread, and the reason for each module, test, skip and fallback.
//
// Scope and validity come from module-results.mjs (scopeOf, invalid); this file adds no rule about what a change reaches. It
// adds the unresolved tests of the last attempt, --extra, the tests that check a changed *.md file and, unless only
// documentation changed, the tree-wide guards. Nothing here reads a file, asks a thread or runs a test.
import { createHash } from "node:crypto";
import { matches } from "../../@boilerplate-loaders/selftest/include/select.mjs";
import { invalid, scopeOf } from "./module-results.mjs";
import { codePointCompare, serializeReceipt } from "./release-receipt.mjs";
import { PENDING_MIGRATION } from "./selftest-inventory.mjs";
import { isDocumentation, ownerOf, VERSION_FILES } from "./selftest-paths.mjs";
import { isService } from "./selftest-services.mjs";

export const PLAN_SCHEMA = "selftest-plan/v2";
// The tests that read documentation of the tree, with the *.md files that each one checks: the gates check-module-md-headings
// and check-pitfalls-headings read every module.md, the linker every skill, and the observation regressions their guide.
// Pitfall: no rule finds such a test. One that starts to read another *.md file needs its line here.
export const DOCUMENTATION_TESTS = {
    "tester@dev/offline-gates": /(^|\/)module\.md$/,
    "documentation/skill-linker": /^[^/]+\/[^/]+\/skills\//,
    "selftest-cli/incremental-selftests-offline": /^@boilerplate\/documentation\/selftest-observation\.md$/,
};

// Where storedResult() reads the result of a module. A file with this name in another place is like every other file.
const isRecord = (file) => Boolean(file) && ownerOf(file).kind === "module" && /^[^/]+\/[^/]+\/testresults\.json$/.test(file);
const CORE_FILE = /^@boilerplate\/(core\/|[^/]+\.mjs$|node-version$)/;
const moduleOfKey = (key) => key.slice(0, key.indexOf("/"));
const byText = (list, textOf) => list.sort((a, b) => codePointCompare(textOf(a), textOf(b)));
const pairOf = (rec) => rec.thread + "\0" + rec.key;

// Why the runner would not take this registration on its thread now, or null. `pending`: the migration tests that the
// running threads do not register. For a thread that does not run, each migration test counts as not registered.
function blockedBy({ thread, key, test, lifecycle }, { pending, isRunning }) {
    if (test.once && test.once !== thread) return { rule: "once", reason: "runs once for its role, on " + test.once };
    if (!isService({ lifecycle })) return { rule: lifecycle + "-thread", reason: "a " + lifecycle + " thread takes no request; its own run holds this test" };
    const deferred = isRunning(thread) ? pending.has(thread + "\0" + key) : test.variants.includes(PENDING_MIGRATION);
    if (deferred) return { rule: "pending-migration", reason: "registered only while its migration is pending" };
    if (!test.skipped) return null;
    return { rule: test.skipReason.startsWith("heavy") ? "heavy" : "runner-policy", reason: test.skipReason };
}

function registrations(inventory, live) {
    return Object.entries(inventory.threads).flatMap(([thread, { lifecycle, tests }]) =>
        Object.entries(tests).map(([key, test]) => {
            const rec = { thread, key, module: test.collection + "/" + test.module, source: test.source, test, lifecycle };
            return { ...rec, blocked: blockedBy(rec, live), guard: Boolean(test.treeWide) && !test.heavy && !test.ownDriveOnly };
        }),
    );
}

function matchesExtra(rec, extra) {
    if (extra.startsWith("=")) return rec.key === extra.slice(1);
    if (extra.includes("/")) return rec.module === extra || rec.source === extra || rec.key.startsWith(extra);
    return rec.test.module === extra || rec.thread === extra;
}

// The changed files that neither the module rule nor the core checksum covers. The plan names them and never counts them as tested.
function notCovered(changes, before, after) {
    const differs = (id) => before.modules[id]?.code !== after.modules[id]?.code || before.modules[id]?.tests !== after.modules[id]?.tests;
    const found = new Map();
    for (const change of changes)
        for (const file of [change.oldPath, change.path]) {
            if (!file || isDocumentation(file)) continue;
            const { kind, collection, module } = ownerOf(file);
            const covered = kind === "module" ? differs(collection + "/" + module) : CORE_FILE.test(file) && before.core !== after.core;
            if (!covered) found.set(file, { path: file, kind });
        }
    return byText([...found.values()], (entry) => entry.path);
}

// `before` and `after` are the `content` of the two snapshots, `recordOf(module)` gives the stored result, `state` the
// unresolved tests (selftest-state.mjs), `services` the Map of readServices(). Where a service is missing, the plan still says
// what the source gives; `missingServices` names it, and the command ends with that outcome.
export function buildSelftestPlan({
    inventory,
    problems = [],
    pending = new Set(),
    services = new Map(),
    diff,
    before,
    after,
    recordOf = () => undefined,
    mode,
    state = { unresolved: [] },
    data = null,
    receiptSha256 = null,
    full = false,
    skipHeavy = false,
    extraScopes = [],
    filters = [],
}) {
    const all = registrations(inventory, { pending, isRunning: (thread) => services.get(thread)?.state === "running" });
    // A stored result is no source; who stores one changes no module. The other side of a rename stays a change.
    const changes = diff.changes.map((c) => ({ ...c, path: isRecord(c.path) ? null : c.path, oldPath: isRecord(c.oldPath) ? null : c.oldPath })).filter((c) => c.path || c.oldPath);
    const byModule = Map.groupBy(all, (rec) => rec.module);
    const ids = [...new Set([...Object.keys(after?.modules ?? {}), ...byModule.keys()])].sort(codePointCompare);
    const idOfName = new Map(ids.map((id) => [id.slice(id.indexOf("/") + 1), id]));

    // A run over a population that is not completely known proves nothing, not even with --full.
    const duplicates = inventory.duplicateKeys.map((d) => d.thread + ": " + d.key + " is registered by " + d.existing + " and by " + d.overwriting);
    const incompleteReasons = [...inventory.incomplete.map((reason) => "unknown test population: " + reason), ...duplicates, ...problems];
    const missing = [...services].filter(([, s]) => s.state !== "running").map(([thread, s]) => ({ thread, state: s.state }));

    const fallbacks = full ? [{ code: "forced-full", reason: "full run explicitly requested (--full)" }] : [];
    if (state.corrupt) fallbacks.push({ code: "corrupt-state", reason: "the state file of the last attempt is unreadable: its failures are unknown" });
    for (const { code, scope, reason } of full ? [] : diff.uncertainties) if (scope === "full") fallbacks.push({ code, reason });
    const bounded = fallbacks.length === 0 && Boolean(before && after);
    if (!bounded && fallbacks.length === 0)
        fallbacks.push({ code: "baseline-without-modules", reason: "the baseline holds no module content: make one with tests.sh --inspect snapshot" });

    const decisions = {};
    const selected = new Map();
    const skipped = new Map();
    const take = (rec, reasonCode, reason) => {
        if (rec.blocked) return void (skipped.has(pairOf(rec)) || skipped.set(pairOf(rec), { thread: rec.thread, key: rec.key, module: rec.module, ...rec.blocked }));
        if (selected.has(pairOf(rec))) return;
        const { thread, key, module, source, test } = rec;
        selected.set(pairOf(rec), { thread, key, module, source, heavy: Boolean(test.heavy), once: test.once || false, reasonCode, reason });
    };
    // `gone`: no request can reach the test again, because it was removed, its migration is complete or its thread or role changed.
    const isGone = (rec) => !rec || ["once", "pending-migration", "task-thread", "manual-thread"].includes(rec.blocked?.rule);
    const byPair = new Map(all.map((rec) => [pairOf(rec), rec]));
    const unresolved = state.unresolved.map(({ thread, key, outcome, run }) => {
        const gone = isGone(byPair.get(thread + "\0" + key));
        return { thread, key, outcome, run, module: idOfName.get(moduleOfKey(key)) ?? null, gone };
    });
    const scope = bounded ? scopeOf(before, after) : {};

    for (const id of ids) {
        const recs = byModule.get(id) ?? [];
        const runnable = recs.filter((rec) => !rec.blocked);
        const open = unresolved.filter((u) => u.module === id);
        const last = open.length ? ["its last check is unresolved: " + [...new Set(open.map((u) => u.thread + " " + u.key + " (" + u.outcome + ")"))].join(", ")] : [];
        const decide = (decision, reasons) => (decisions[id] = { decision, reasons: [...new Set(reasons)], tests: runnable.length });
        if (!bounded || open.length || scope[id]) {
            // A guard runs in every plan that has a module under check, so a stored result does not have to hold it (stage-selftest-thread.mjs plan()).
            const checked = byText(
                runnable.filter((rec) => !rec.guard),
                pairOf,
            );
            const required = Object.fromEntries([...Map.groupBy(checked, (rec) => rec.key)].map(([key, held]) => [key, held.map((rec) => rec.thread)]));
            const why = scope[id] ? invalid({ record: recordOf(id), content: after, module: id, mode, required }) : [];
            for (const rec of recs.filter((r) => r.blocked)) take(rec);
            if (!runnable.length) decide("no-tests", [...last, ...(scope[id] ?? []), "no running service registers a test of it that this run can start"]);
            else if (!bounded) decide("run", [...fallbacks.map((f) => f.reason), ...last]);
            else if (!last.length && !why.length)
                decide("valid", [...scope[id], "its stored result is valid" + (checked.length ? ", verified at " + recordOf(id).verifiedAt : "")]);
            else decide("run", [...last, ...(scope[id] ?? []), ...why]);
        } else decide("outside", ["neither it nor a direct dependency changed"]);
        if (decisions[id].decision !== "run") continue;
        const code = !bounded ? fallbacks[0].code : last.length ? "unresolved" : "module";
        for (const rec of runnable) take(rec, code, decisions[id].reasons.join("; "));
    }

    for (const extra of extraScopes) {
        const held = all.filter((rec) => matchesExtra(rec, extra));
        if (!held.length && !ids.includes(extra) && !idOfName.has(extra)) incompleteReasons.push("--extra " + extra + " names no test, module or thread");
        for (const rec of held) take(rec, "extra-scope", "required by --extra " + extra);
    }
    const files = changes.flatMap((c) => [...new Set([c.oldPath, c.path])].filter(Boolean));
    const documents = files.filter((file) => file.endsWith(".md"));
    for (const [key, isChecked] of Object.entries(DOCUMENTATION_TESTS)) {
        const held = documents.filter((file) => isChecked.test(file));
        if (held.length) for (const rec of all.filter((r) => r.key === key)) take(rec, "documentation", "it checks " + held.length + " changed *.md file(s)");
    }
    // Each checkpoint steps the version, so a step beside the documentation does not make it another change.
    const sources = files.filter((file) => !VERSION_FILES.has(file));
    const documentationOnly = bounded && sources.length > 0 && sources.every(isDocumentation);
    if (!documentationOnly) for (const rec of all.filter((r) => r.guard)) take(rec, "tree-wide", "a tree-wide guard runs unless only documentation changed");

    const kept = byText(
        [...selected.values()].filter((entry) => matches(entry.key, filters)),
        pairOf,
    );
    const notRequired = all.length - selected.size - skipped.size;
    for (const [pair, { thread, key, module, heavy }] of selected)
        if (heavy && !matches(key, filters)) skipped.set(pair, { thread, key, module, rule: "filter", reason: "heavy; the filter leaves it out: " + byPair.get(pair).test.heavy });
    // The rules after the module rule can take single tests of a module, and a filter can leave tests of each module out.
    for (const [id, list] of Map.groupBy(selected.values(), (s) => s.module)) {
        const { decision, reasons, tests } = decisions[id];
        const sent = list.filter((s) => matches(s.key, filters));
        const why = decision === "run" ? reasons : [...new Set(list.map((s) => s.reason)), ...reasons];
        if (sent.length < list.length) why.unshift("the filter keeps " + sent.length + " of its " + list.length + " selected tests");
        const held = new Set(sent.map(pairOf));
        const notSent = sent.length ? byModule.get(id).filter((rec) => !rec.blocked && !held.has(pairOf(rec))) : [];
        decisions[id] = {
            decision: !sent.length ? "filtered" : notSent.length ? "part" : "run",
            reasons: why,
            tests,
            ...(notSent.length ? { notSent: notSent.map(({ thread, key }) => ({ thread, key })) } : {}),
        };
    }
    const byThread = Object.fromEntries(Object.entries(Object.groupBy(kept, (s) => s.thread)).map(([thread, list]) => [thread, list.map((s) => s.key)]));

    const uncovered = bounded ? notCovered(changes, before, after) : [];
    const unchanged = changes.length === 0 && (data === null || data.changes.length + data.uncertainties.length === 0);
    const status = () => {
        if (incompleteReasons.length) return "incomplete";
        if (filters.length && !kept.length) return "filter-empty";
        if (!bounded) return "full";
        return unchanged && !unresolved.length && kept.every((s) => s.reasonCode === "tree-wide") ? "empty" : "selected";
    };
    const plan = {
        schema: PLAN_SCHEMA,
        application: inventory.application,
        status: status(),
        canIssueFullProof: false, // only verify.sh issues a release proof
        request: { full, skipHeavy, extra: extraScopes, filters },
        identity: {
            baselineDigest: diff.baselineDigest,
            candidateDigest: diff.candidateDigest,
            receiptSha256,
            mode,
            services: Object.fromEntries([...services].map(([thread, s]) => [thread, s.identity])),
        },
        incompleteReasons,
        missingServices: missing,
        fallbacks,
        change: { files: changes.length, core: bounded ? before.core !== after.core : null, documents: documents.length, documentationOnly, uncovered, data },
        modules: decisions,
        unresolved,
        byThread,
        selected: kept,
        skipped: byText([...skipped.values()], pairOf),
        summary: {
            registered: all.length,
            selected: kept.length,
            skipped: skipped.size,
            filteredOut: all.length - kept.length - skipped.size - notRequired,
            notRequired,
        },
    };
    return { ...plan, digest: createHash("sha256").update(serializeReceipt(plan)).digest("hex") };
}

// Compares the plan with a second reading of the candidate, the receipt and the services, made just before the first request.
export function revalidatePlan({ plan, candidateDigest, receiptSha256, services }) {
    const errors = [];
    const { identity } = plan;
    if (plan.schema !== PLAN_SCHEMA) errors.push({ code: "plan-schema", reason: "incompatible plan schema: " + String(plan.schema) });
    if (candidateDigest !== identity.candidateDigest) errors.push({ code: "candidate-changed", reason: "the candidate changed since the plan was made" });
    if (receiptSha256 !== identity.receiptSha256) errors.push({ code: "receipt-changed", reason: "the release receipt changed since the plan was made" });
    for (const [thread, planned] of Object.entries(identity.services)) {
        const now = services.get(thread);
        if (now?.state !== "running") errors.push({ code: "missing-service", reason: "the required service " + thread + " is " + (now?.state ?? "absent") });
        else if (now.identity !== planned) errors.push({ code: "service-restarted", reason: "the service " + thread + " restarted since the plan was made" });
    }
    return errors;
}
