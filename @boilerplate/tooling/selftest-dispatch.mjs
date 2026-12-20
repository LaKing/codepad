// @DOC Runs a selftest plan: sends the exact keys to one service after another, reconciles each reply with the plan, and says what stays unresolved and whether an earlier release proof still holds.
//
// The request itself (progress, cancellation, the wait for the running bodies, a busy runner) is the one of the stage driver
// (stage-selftest-thread.mjs). Setup, serial barriers, phases, deadlines and orphans belong to the runner in the thread: it
// gets the keys of one thread as one request.
import { randomUUID } from "node:crypto";
import { revalidatePlan } from "./selftest-plan.mjs";
import { pairId, setProofsAside, updateState } from "./selftest-state.mjs";

// Each outcome of the command with its exit code; `planned` is the one of --plan. The documentation holds the same table.
export const EXIT_CODES = { passed: 0, planned: 0, failed: 1, interrupted: 1, usage: 2, "filter-empty": 3, incomplete: 4, "missing-service": 5, stale: 6, unresolved: 7 };

export const missingText = (plan) => plan.missingServices.map((m) => m.thread + " is " + m.state).join("; ");

// Reads one thread's reply against its planned keys: { problems, outcomes: Map key -> { state, text, ms } }. With a problem
// no PASS of the reply counts: a reply that breaks one rule can hide what else is wrong with it.
export function readReply(thread, keys, { out, code, complete, results }) {
    const outcomes = new Map();
    const problems = [];
    const planned = new Set(keys);
    const own = results.filter((r) => r.test.startsWith("("));
    for (const r of own) problems.push(r.test + (r.text ? " " + r.text : ""));
    for (const r of results) {
        if (own.includes(r)) continue;
        if (!planned.has(r.test)) problems.push("answered for " + r.test + ", which the plan does not hold");
        else if (outcomes.has(r.test)) problems.push("answered more than once for " + r.test);
        else outcomes.set(r.test, r);
    }
    const missing = keys.filter((key) => !outcomes.has(key));
    if (missing.length) problems.push("no result for " + missing.join(", "));
    const failed = results.filter((r) => r.state === "FAIL").length;
    if (!complete) problems.push("the reply ended without the closing line of the CLI");
    else {
        // The runner counts its own result lines, so a line that could not be read is found here.
        const summary = out.split("\n").findLast((line) => line.startsWith(thread + ": "));
        const [, count, red] = summary?.match(/: (\d+) tests, (\d+) failed(?:;|$)/) ?? [];
        if (Number(count) !== results.length || Number(red) !== failed)
            problems.push("the reply is unreadable: " + results.length + " results and " + failed + " failures read, the summary says " + (count ?? "nothing"));
        const closing = out.split("\n").filter((line) => /^\.\.\. (DONE|FAILED)$/.test(line));
        if (closing.length !== 1) problems.push("the reply has " + closing.length + " closing lines");
        else if ((closing[0] === "... DONE") !== (code === 0)) problems.push("the closing line " + closing[0] + " does not agree with exit " + code);
    }
    if (code !== 0 && !failed) problems.push("the CLI exited " + code + " without a failed test");
    return { problems, outcomes };
}

// What a run changes in the unresolved tests: { drop: Set of pairs, put: [entries] }. `results` holds each dispatched pair.
// A module with a failure stays unresolved until each of its required tests has a valid outcome on each thread where it
// must run. So its first failure also puts in the tests that this run did not send or that skipped themselves.
// Only a pass is a valid outcome: a skip resolves nothing. A test that no request can reach any more leaves when all tests of
// its module were sent in one run and passed.
function changesOf({ plan, results }) {
    const at = new Map(results.map((r) => [pairId(r), r]));
    const ofModule = Map.groupBy(results, (r) => r.module);
    const isWhole = (id) => {
        const sent = ofModule.get(id) ?? [];
        return id === null || (sent.length === plan.modules[id].tests && sent.every((r) => r.outcome === "passed"));
    };
    const drop = new Set();
    for (const old of plan.unresolved) if (at.get(pairId(old))?.outcome === "passed" || (old.gone && isWhole(old.module))) drop.add(pairId(old));
    const put = [];
    const add = ({ thread, key }, outcome, reason) => put.push({ thread, key, outcome, reason });
    for (const [id, sent] of ofModule) {
        const bad = sent.filter((r) => ["failed", "interrupted"].includes(r.outcome));
        for (const r of bad) add(r, r.outcome, r.reason);
        if (!bad.length || plan.unresolved.some((old) => old.module === id)) continue;
        for (const r of sent.filter((r) => r.outcome === "skipped")) add(r, "interrupted", "it skipped itself while another test of its module failed");
        for (const pair of plan.modules[id].notSent ?? []) add(pair, "interrupted", "it was not sent when another test of its module failed");
    }
    return { drop, put };
}

// `readIdentity()` reads the candidate, the receipt and the services again: { candidateDigest, receiptSha256, services }.
// `ctx` is the one of the stage driver; its print() gets the lines of the threads. Returns the execution part of the answer; `outcome` is a key of EXIT_CODES.
export async function executePlan({ plan, ctx, stateFile, readIdentity }) {
    const run = randomUUID();
    const result = { outcome: "passed", error: null, requests: 0, passed: 0, failed: [], interrupted: [], skipped: [], problems: [], results: [], modules: {}, unresolved: [] };
    const stop = (outcome, error) => ({ ...result, outcome, error });
    const isCorrupt = plan.fallbacks.some((f) => f.code === "corrupt-state");
    if (plan.status === "incomplete") return stop("incomplete", plan.incompleteReasons.join("; "));
    if (plan.missingServices.length) return stop("missing-service", missingText(plan));
    if (plan.status === "filter-empty") return stop("filter-empty", "the filter matches no test of the plan");

    let services = new Map();
    const onSignal = () => {
        if (ctx.cancelled) return;
        ctx.cancelled = true;
        ctx.print("cancelled by a signal: no further request starts; waiting for the running tests to end and clean up");
        for (const { client } of services.values()) client?.cancel();
        ctx.wake();
    };
    const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
    for (const signal of signals) process.on(signal, onSignal);
    const reasons = (errors) => errors.map((e) => "[" + e.code + "] " + e.reason).join("; ");
    const outcomeOf = (errors) => (errors.every((e) => e.code === "missing-service") ? "missing-service" : "stale");
    let settleProofs = () => {};
    let clean = false;
    try {
        const now = await readIdentity();
        services = now.services;
        const errors = revalidatePlan({ plan, ...now });
        if (errors.length) return stop(outcomeOf(errors), reasons(errors));
        if (ctx.cancelled) return stop("interrupted", "cancelled by a signal before the first request");

        const threads = Object.keys(plan.byThread);
        const pairs = plan.selected.map(({ thread, key, module }) => ({ thread, key, module, outcome: "interrupted", reason: "its run did not end" }));
        // A state that says nothing is replaced only by a run that held every test: until then its failures are unknown.
        const replaces = !isCorrupt || (!plan.request.filters.length && !plan.request.skipHeavy);
        const write = (changes) => (replaces ? updateState({ directory: ctx.state, file: stateFile, run, ...changes }) : changes.put);
        if (threads.length) {
            settleProofs = setProofsAside({ directory: ctx.state, root: ctx.instance, file: stateFile });
            write({ put: changesOf({ plan, results: pairs }).put });
        }
        for (const thread of threads) {
            if (ctx.cancelled) break;
            const keys = plan.byThread[thread];
            const problem = (reason) => result.problems.push({ thread, reason });
            ctx.fail = (_name, entry, text) => problem("(" + entry + ") " + text);
            ctx.print(thread + ": " + keys.length + " tests");
            result.requests++;
            const reply = await services.get(thread).client.request([...keys.map((key) => "=" + key), "--benchmarks"]);
            const { problems, outcomes } = readReply(thread, keys, reply);
            // PASS and SKIP lines streamed already; a failure with its stack is in the reply only.
            const text = reply.out.split("\n").filter((line) => line && !/^(PASS|SKIP|\.\.\.) /.test(line));
            if (text.length) ctx.print(text.join("\n"));
            for (const reason of reply.notStarted ? ["its request was not started"] : problems) problem(reason);
            const trusted = !result.problems.some((p) => p.thread === thread);
            for (const pair of pairs.filter((p) => p.thread === thread)) {
                const found = outcomes.get(pair.key);
                if (!found) continue;
                pair.ms = found.ms;
                if (found.state === "FAIL") Object.assign(pair, { outcome: "failed", reason: found.text || "failed" });
                else if (trusted) Object.assign(pair, { outcome: found.state === "PASS" ? "passed" : "skipped", reason: found.text || null });
                else pair.reason = "the reply of its thread is not valid";
            }
        }
        if (ctx.cancelled) await Promise.all([...services.values()].map(({ client }) => client?.settle()));
        // Like a full sweep (bp_sweep_current): results across a release or a restart prove nothing about the plan.
        const after = threads.length && !ctx.cancelled ? await readIdentity({ candidate: false }) : null;
        const drift = after ? revalidatePlan({ plan, ...after, candidateDigest: plan.identity.candidateDigest }) : [];
        if (drift.length)
            for (const pair of pairs) if (pair.outcome !== "failed") Object.assign(pair, { outcome: "interrupted", reason: "the release or a service changed during the run" });

        if (threads.length || plan.unresolved.length) result.unresolved = write({ seen: plan.unresolved, ...changesOf({ plan, results: pairs }) });
        const listed = (outcome) => pairs.filter((p) => p.outcome === outcome).map(({ thread, key, reason }) => ({ thread, key, reason }));
        Object.assign(result, { passed: listed("passed").length, failed: listed("failed"), interrupted: listed("interrupted"), skipped: listed("skipped"), results: pairs });
        for (const [module, list] of Map.groupBy(pairs, (p) => p.module)) {
            const required = plan.modules[module].tests;
            const name = module.slice(module.indexOf("/") + 1) + "/";
            const open = result.unresolved.some((u) => u.key.startsWith(name));
            result.modules[module] = { passed: !open && list.length === required && list.every((p) => p.outcome === "passed"), required, dispatched: list.length };
        }
        if (ctx.cancelled) result.outcome = "interrupted";
        else if (drift.length) return stop(outcomeOf(drift), reasons(drift));
        else if (result.failed.length) result.outcome = "failed";
        else if (result.problems.length || result.interrupted.length) result.outcome = "interrupted";
        else if (result.unresolved.length || !replaces) {
            result.outcome = "unresolved";
            result.error = replaces ? "an earlier failure or interruption has no pass yet" : "the state file of the last attempt is unreadable; run all tests without a filter";
        }
        clean = result.outcome === "passed";
        return result;
    } catch (err) {
        // What was sent stays unresolved in the state file, as after a kill.
        return stop("interrupted", "the dispatcher failed: " + err.message);
    } finally {
        settleProofs(clean);
        for (const signal of signals) process.off(signal, onSignal);
    }
}
