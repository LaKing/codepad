// @DOC Global selftest registry and runner — tests register per-thread via the selftest loader; modules run concurrently
// (anonymous default: the core loader CALLS it and assigns the returned object to ß.selftest)
//
// Decision: this file stays whole, above the 250-line goal. A registry is one closure (createRegistry): its
// test table, its serial-module table, the record of recent runs and the timed-out bodies still running are
// private to it, and register, execute, run, probe and captureErrors all read them. That privacy is the
// feature: ß.selftest.isolated() hands a test a second registry that shares nothing with the thread's. Split
// across files, the tables would be passed to every function or become module-level state, and a module-level
// table is exactly what an isolated registry must not share. What does separate is already out: fixtures,
// scheduling, selection, write expectations, deadlines, orphan rules, test file import and observation (include/).
import { fixtures, registerDocumentIds } from "./include/fixtures.mjs";
import { schedule } from "./include/schedule.mjs";
import { filterList, selection, plan as planSelection, ORDERED_PHASES } from "./include/select.mjs";
import { expectWrite } from "./include/expect.mjs";
import { TIMED_OUT, raceDeadline, createOrphans } from "./include/deadline.mjs";
import { orphanRules } from "./include/orphanRules.mjs";
import { listTests, importTest } from "./include/load.mjs";
import { observer, openObservation } from "./include/observation.mjs";

const DEFAULT_CONCURRENCY = 3;
// Per-test deadline (config/selftest-runner.json `testDeadlineMs`): more than twice the slowest measured test
// (the `heavy` declarations name the measured figures) and below the tester's smallest per-thread budget
// (300 s, tester@dev module@tester.mjs), so one stuck test is a named FAIL, not a lost suite.
const DEFAULT_TEST_DEADLINE_MS = 180000;
// How long a run waits for a timed-out body before it gives up on it (include/orphanRules.mjs).
const DEFAULT_ORPHAN_GRACE_MS = 30000;

// What this runner and the selftest CLI beside it understand, read over `eval` by
// @boilerplate/tooling/stage-module-selftest.sh before it sends a multi-filter request: an older thread takes
// only the first filter and ignores unknown flags, so asking it blind would run one module and report a pass.
const FEATURES = Object.freeze(["filters", "list", "inventory", "skip-heavy", "first", "progress", "expect-write", "external", "tree-wide", "ordered-phases", "cancel", "observe"]);

// Shared by every registry, so a marker made through ß.selftest.skip also skips in an isolated one.
const skips = new WeakSet();
function skip(reason) {
    if (typeof reason !== "string" || !reason.trim()) throw new TypeError("A selftest skip requires a reason");
    const result = Object.freeze({ reason: reason.trim() });
    skips.add(result);
    return result;
}

// A passing test's one-line measurement, carried as `note` on its report entry: test log lines
// go to tests.log, which a deployment's verifier does not collect, so a figure a criterion asks
// to see (a size, a count) travels in selftest.report instead. Bounded; a marker, like skip.
const NOTE_MAX = 500;
const notes = new WeakSet();
function note(text) {
    if (typeof text !== "string" || !text.trim()) throw new TypeError("A selftest note requires text");
    const result = Object.freeze({ note: text.trim().slice(0, NOTE_MAX) });
    notes.add(result);
    return result;
}

// A string from `read()`, or undefined when reading or coercing throws or yields no string.
function readString(read) {
    try {
        const value = read();
        return typeof value === "string" ? value : undefined;
    } catch {
        return undefined;
    }
}

// A test may throw anything: `null`, a string, a revoked Proxy, an object whose `message`,
// `stack`, `toString` or `Symbol.toStringTag` throws or coerces to something that throws.
// Formatting it must not throw in turn, or runOne would reject and its module's remaining tests
// would never run. Every step is guarded and the chain ends in a constant, so the result is
// always two strings.
function describeThrown(e) {
    const present = e !== null && e !== undefined;
    const message = readString(() => (present && e.message ? String(e.message) : undefined));
    const error = message ?? readString(() => String(e)) ?? readString(() => Object.prototype.toString.call(e)) ?? "(unprintable thrown value)";
    const stack = readString(() => (present && e.stack ? String(e.stack).split("\n").slice(0, 5).join("\n") : "")) ?? "";
    return { error, stack };
}

// The running test's undeclared red lines (ß.selftestRedLines), under the key the sinks recorded them by.
function runningRedLines(read) {
    const route = ß.selftestRoute();
    if (route === false) return [];
    return ß.selftestRedLines[read](route.key);
}

// `orphan(body)` is called when the body outlived `deadlineMs`: the runner stops waiting, the body keeps
// running (nothing can cancel it) and include/orphanRules.mjs decides what may start beside it.
// `record` is the test's record in an observed run, else null (include/observation.mjs).
async function settle(key, t, started, { deadlineMs, orphan }, record) {
    try {
        const start = () => observer.body(record, () => t.fn());
        const body = (async () => (t.system ? await ß.context.runAsSystem(start) : await ß.context.run({}, start)))();
        const result = await raceDeadline(body, deadlineMs);
        const ms = Date.now() - started;
        if (result === TIMED_OUT) {
            orphan(body);
            ß.ntc("selftest: " + key + " exceeded its " + deadlineMs + "ms deadline after " + ms + "ms; its body still runs");
            return {
                test: key,
                pass: false,
                timedOut: true,
                ms,
                error: "exceeded its " + deadlineMs + "ms selftest deadline (elapsed " + ms + "ms); its body was not cancelled and may still be running",
            };
        }
        // A test that takes seconds is stalling on something (boot-window RPC, index build, …).
        // Log it HERE — when the caller's suite RPC times out, this thread-local line is the
        // only trace of which test ate the budget.
        if (ms > 10000) ß.ntc("selftest: slow test " + key + " took " + ms + "ms");
        // Only a successfully returned marker skips; thrown errors, including finally/cleanup
        // failures, always retain the ordinary failure path. `selfSkipped` tells this skip from the runner's own ones (a
        // deadline, an orphan, a cancellation, the selection): a reader trusts the mark, not the text of the reason.
        if (skips.has(result)) return { test: key, skipped: true, selfSkipped: true, reason: result.reason, ms };
        if (notes.has(result)) return { test: key, pass: true, note: result.note, ms };
        return { test: key, pass: true, ms };
    } catch (e) {
        // Short stack (first frames below the test body) makes a failure locatable without
        // re-running — selftest.run never throws, so this is the only diagnostic that travels.
        const ms = Date.now() - started;
        if (ms > 10000) ß.ntc("selftest: slow test " + key + " took " + ms + "ms (failed)");
        const { error, stack } = describeThrown(e);
        return { test: key, pass: false, error, stack, ms };
    }
}

// Runs one test. Each test executes in an explicitly controlled context: runAsSystem when the test
// exports `system = true`, otherwise a fresh empty context — deterministic regardless of the caller
// (CLI eval, RPC deny-context, or the system-context boot sequence). Never throws.
async function runOne(key, t, limits) {
    // `logTest` marks every line this test produces as TEST output, so it is written to
    // runtime/log/<run>/threads/<starter>.<thread>/<attempt>/tests.log instead of the operational
    // log (ß.selftestRoute + makeLogger) and is skipped by log persistence. It is carried across
    // nested context switches and privilege elevation by ß.context, so a test that enters its own
    // context — a permission probe, a socket handler, an RPC — stays attributed. ß.context is
    // AsyncLocalStorage, so tests running side by side keep their own key. It confers no authority
    // and is inert outside a registered selftest.
    //
    // The scope wraps the WHOLE per-test try/catch, this runner's own slow-test notice included: a
    // line the runner emits ABOUT a test is test output too. `started` is taken once the scheduler
    // let the test start, so `ms` is the test's own time, never time spent waiting for a slot.
    const started = Date.now();
    return await ß.context.run({ logTest: key }, async () => {
        runningRedLines("take"); // a late line of an earlier run is not this run's
        const record = limits.observation?.begin(key, t) ?? null;
        const entry = await settle(key, t, started, limits, record);
        if (record !== null) limits.observation.finish(record, entry);
        const redLines = runningRedLines("take");
        return redLines.length > 0 ? { ...entry, redLines } : entry;
    });
}

// `config/selftest-runner.json` (config/runner.mjs), read at every run; a missing or refused
// config falls back to the default.
function configuredConcurrency() {
    const value = ß.config?.selftest?.runner?.concurrency;
    return Number.isInteger(value) && value >= 1 ? value : DEFAULT_CONCURRENCY;
}

function configuredTestDeadline() {
    const value = ß.config?.selftest?.runner?.testDeadlineMs;
    return Number.isInteger(value) && value >= 1 ? value : DEFAULT_TEST_DEADLINE_MS;
}

// How many finished runs a registry remembers for overlapping(); running ones are always kept.
const RECENT_RUNS = 32;

function createRegistry() {
    const tests = new Map(); // "module/name" → { module, name, file, fn, system, destructive, serial, isolated, benchmark, heavy, external, once, treeWide, ownDriveOnly }
    const serialModules = new Map(); // module → reason
    const duplicates = []; // { key, existing, overwriting }
    const runs = []; // { key, start, end } of this registry's recent test runs, oldest first
    // Timed-out bodies still running, across runs. The settle notice runs in the body's own context, so it
    // lands in tests.log under the test's key.
    const orphans = createOrphans((o, outcome) =>
        ß.ntc("selftest: " + o.key + " settled " + (Date.now() - o.timedOutAt) + "ms after its deadline" + (outcome.error ? " (threw)" : "")),
    );
    let runCount = 0;
    // The whole-suite run whose lead/middle/tail requests this registry is serving: `{ id, runId, spoiled }`, or null.
    // One record, because a module spoiled by a timeout in one phase must stay spoiled in the next, as in an unphased
    // run. A lead request with a new id replaces it, so a later run starts clean whatever became of this one.
    let phaseRun = null;
    // The selftest commands under way, by their --progress file: `file → AbortController`. The CLI adds an entry before
    // it loads anything and removes it when it answers; `--cancel` and the stage driver's probe read it.
    const requests = new Map();

    // Records one test run for overlapping(). Diagnostic only: it decides nothing about scheduling.
    async function tracked(key, run) {
        const entry = { key, start: Date.now(), end: null };
        runs.push(entry);
        while (runs.length > RECENT_RUNS) {
            const finished = runs.findIndex((r) => r.end !== null);
            if (finished < 0) break;
            runs.splice(finished, 1);
        }
        try {
            return await run();
        } finally {
            entry.end = Date.now();
        }
    }

    // `overlapping(since)` — the tests running now or ended at or after `since` (epoch ms), with their
    // time so far. vmfunctions' timeout trace reads it, so a deadline names the tests that shared the
    // thread with the timed-out execution, including one that already finished.
    function overlapping(since) {
        const now = Date.now();
        return runs.filter((r) => r.end === null || r.end >= since).map((r) => ({ key: r.key, ms: (r.end ?? now) - r.start, running: r.end === null }));
    }

    function register({
        module,
        name,
        file,
        fn,
        system = false,
        destructive = false,
        serial = false,
        isolated = false,
        benchmark = false,
        heavy = false,
        external = false,
        once = false,
        treeWide = false,
        ownDriveOnly = false,
    }) {
        const key = module + "/" + name;
        // Loud on collision instead of silently overwriting — two test files
        // resolving to the same key (e.g. a name clash) is an authoring bug.
        if (tests.has(key)) {
            duplicates.push({ key, existing: tests.get(key).file, overwriting: file });
            ß.err("selftest: duplicate test key '" + key + "' — " + file + " overwrites " + tests.get(key).file);
        }
        tests.set(key, { module, name, file, fn, system, destructive, serial, isolated, benchmark, heavy, external, once, treeWide, ownDriveOnly });
    }

    // A module none of whose tests may run beside any other test (module-root selftest.json).
    function serialModule(module, reason) {
        serialModules.set(module, reason);
    }

    // Discovered test files not imported yet, in discovery order. load() imports them one after another, so the
    // registration order is the discovery order; it never rejects (importTest registers a failure as a test).
    const pending = [];
    let loading = Promise.resolve();
    let importing = false;
    function load() {
        loading = loading.then(async () => {
            importing = true;
            while (pending.length > 0) await importTest({ register }, pending.shift());
            importing = false;
        });
        return loading;
    }
    // Nothing deferred and no import under way: run() then starts its tests in the same tick as before, which the
    // lease contract relies on (selftest-cli/suite-ownership: a second run() sees the first one's body started).
    const loaded = () => pending.length === 0 && !importing;

    // `discover({ dir, module, loader, context, production })` — the selftest loader's step for one selftest
    // directory (module.mjs). It lists the files that apply to this thread and imports them at once, unless
    // `production`: a production thread imports no test code at boot, so a broken test file cannot stop it; the
    // first load() (run(), the selftest CLI) imports them.
    async function discover({ dir, module, loader, context, production }) {
        for (const { name, file, url } of listTests(dir)) pending.push({ module, name, loader, file: loader + "/" + file, url, context });
        if (!production) await load();
    }

    // Selection first (include/select.mjs: filters, once, phase, the external/destructive/benchmark/heavy skips), then the
    // scheduler runs the rest; results are in registration order. A destructive test, when run, is exclusive like
    // a serial one. `phase` (tester@dev two-phase run): "isolated" runs only the isolated tests, each as its own
    // scheduling unit — none shares state with another, so module order does not bind them; "shared" runs every
    // other test; no phase runs all. A `once` test is left out on every thread but its representative (`once`
    // holds that thread's name): not a skip, the run simply does not hold it, so the suite names it once;
    // `everywhere` (CLI --everywhere) runs it on this thread anyway. A `benchmark` test is a skip unless
    // `benchmarks`, a `heavy` one is a skip only with `skipHeavy` (the per-issue module run), an `external` one is a
    // skip on an ephemeral instance (ß.EPHEMERAL_INSTANCE: no secrets, no outbound network) whatever the flags.
    // `includeTreeWide` (CLI --tree-wide, the modules tier) also holds every `treeWide` test that is neither heavy nor
    // `ownDriveOnly` whatever the filter; with no filter it holds only those. `first` (test keys) starts the modules
    // holding them before the others (include/schedule.mjs).
    // `onResult(entry)` is called once per result as it is known — skips at once, run tests as they finish — so
    // a caller can stream them; it cannot change or stop the run, and what it throws is dropped.
    // Deadline (include/deadline.mjs, include/orphanRules.mjs): every test gets `testDeadlineMs`; one that exceeds it
    // is a FAIL `timedOut` naming its time, the rest of its group (its module; in the isolated phase only itself) is a
    // SKIP, since it shares fixtures with a body that still runs, and the other groups go on under rules R1–R5.
    // Phases lead, middle and tail (include/select.mjs ORDERED_PHASES) with one `phaseRunId` are one run: they keep
    // module order, each module stays its own group, and spoiled modules and the orphan rules carry over.
    // `signal` (an AbortSignal) stops starting tests: the rest is a SKIP "run cancelled" with `cancelled: true`, the only
    // mark a reader may trust: a test's own error, note or skip reason can hold the same words. `onStart(key)` is
    // called as a test body starts, like `onResult`; what it throws is dropped.
    async function execute({
        first = [],
        onResult,
        onStart,
        signal,
        testDeadlineMs = configuredTestDeadline(),
        orphanGraceMs = DEFAULT_ORPHAN_GRACE_MS,
        runId,
        observation = null,
        // group → why it is spoiled: a test of it timed out, or was not run because of an orphan. Either way the
        // later tests of the group would run on fixtures their predecessor never finished or never set up.
        spoiled = new Map(),
        concurrency = configuredConcurrency(),
        ...options
    } = {}) {
        const { results, items } = selection(tests, serialModules, { ephemeral: ß.EPHEMERAL_INSTANCE === true, ...options }, ß.THREAD);
        const report = (entry) => {
            try {
                if (typeof onResult === "function") onResult(entry);
            } catch {
                // a progress sink's failure is the caller's to notice; the run's results stay complete
            }
            return entry;
        };
        for (const entry of results) if (entry) report(entry);
        const rules = orphanRules({ orphans, runId, signal, serialModules });
        const notRun = (t, reason, more = {}) => report({ test: t.key, skipped: true, reason: "not run: " + reason, ms: 0, ...more });
        const runTest = async (t) => {
            const group = t.group ?? t.module;
            if (spoiled.has(group)) return notRun(t, spoiled.get(group));
            let blocked = rules.before(t);
            if (blocked && typeof blocked.then === "function") blocked = await blocked;
            if (blocked) {
                spoiled.set(group, t.key + " was not run earlier in this group (" + blocked.reason + ")");
                return report(blocked);
            }
            if (signal?.aborted) return notRun(t, "run cancelled (" + String(signal.reason?.message ?? signal.reason ?? "aborted") + ")", { cancelled: true });
            let left = null;
            const orphan = (body) => (left = orphans.add({ key: t.key, exclusive: rules.isExclusive(t), runId, graceMs: orphanGraceMs, body }));
            try {
                if (typeof onStart === "function") onStart(t.key);
            } catch {
                // like onResult: a progress sink cannot change the run
            }
            const entry = await tracked(t.key, () => runOne(t.key, t, { deadlineMs: testDeadlineMs, orphan, observation }));
            if (left) {
                spoiled.set(group, t.key + " exceeded its " + testDeadlineMs + "ms deadline earlier in this group");
                await rules.after(t, left);
            }
            return report(entry);
        };
        const scheduler = { concurrency, runOne: runTest, serialModules, phase: options.phase, first: new Set(Array.isArray(first) ? first : []) };
        // tests.sh and the module drive visit one thread at a time. Both can run this
        // thread's private fixtures first under the same lease. Explicit phases own their order.
        const full = options.benchmarks && !options.includeTreeWide && !options.skipHeavy && !options.destructive && !filterList(options.filter).length;
        const drive = options.includeTreeWide && options.skipHeavy;
        const split = (full || drive) && !options.phase && concurrency > 1 && ß.config?.selftest?.runner?.lanes !== 1 && !scheduler.first.size;
        const privateTests = split ? items.filter(({ t }) => t.isolated && !t.serial && !serialModules.has(t.module)) : [];
        if (privateTests.length > 1) {
            const privateKeys = new Set(privateTests.map(({ t }) => t.key));
            const shared = items.filter(({ t }) => !privateKeys.has(t.key));
            for (const { t } of privateTests) t.group = t.key;
            await schedule(privateTests, results, scheduler);
            // A deadline ends the scheduler's promise, even if a body is still alive.
            await orphans.wait(orphans.alive(), signal);
            const left = orphans.alive()[0];
            if (left) {
                for (const { index, t } of shared) results[index] = notRun(t, "orphan " + left.key + " still running after the isolated phase");
                if (shared.length) rules.recordBlockedBy(left);
            } else await schedule(shared, results, scheduler);
        } else await schedule(items, results, scheduler);
        const quarantine = rules.verdict();
        if (quarantine) results.push(report(quarantine));
        return results;
    }

    // `plan(options)` — what run(options) would hold on this thread, without running it (CLI --list). It reads only
    // imported tests: a caller on a production thread awaits load() first.
    const plan = (options = {}) => planSelection(tests, serialModules, { ephemeral: ß.EPHEMERAL_INSTANCE === true, ...options }, ß.THREAD);

    // `inventory(options)` — machine-readable test registrations for this thread without executing any test body.
    // @boilerplate/tooling/selftest-inventory.mjs normalizes it, so it also names what that file cannot ask a thread for:
    // the application, the thread's lifecycle and roles, and each module's collection.
    function inventory(options = {}) {
        const definition = ß.thread?.() ?? {};
        const planned = new Map(plan(options).map((entry) => [entry.test, entry]));
        const entries = [];
        for (const [key, t] of tests) {
            const p = planned.get(key);
            entries.push({
                key,
                collection: ß.ModuleManager?.getModuleContext(t.module)?.collection ?? null,
                module: t.module,
                name: t.name,
                file: t.file,
                system: t.system === true,
                destructive: t.destructive === true,
                serial: t.serial || false,
                serialModule: serialModules.get(t.module) ?? false,
                isolated: t.isolated || false,
                benchmark: t.benchmark || false,
                heavy: t.heavy || false,
                external: t.external || false,
                once: t.once || false,
                treeWide: t.treeWide || false,
                ownDriveOnly: t.ownDriveOnly || false,
                selected: p ? p.run === true : false,
                skipped: p ? p.skipped === true : false,
                skipReason: p?.skipped ? p.reason : null,
            });
        }
        return {
            application: ß.STARTER ?? null,
            thread: ß.THREAD ?? null,
            lifecycle: definition.lifecycle ?? "service",
            roles: Object.keys(definition.roles ?? {}),
            pending: pending.length,
            duplicateKeys: [...duplicates],
            tests: entries,
        };
    }

    // The lease survives caller/RPC timeouts. Every test resolves by its deadline, so execute() is bounded; the
    // lease is then held only while this run's own orphans may still settle: until their latest grace, or not at
    // all once `signal` aborted. An orphan that outlives that stays on the registry and blocks later runs (R3/R4).
    // `observe: { onRecord(line), settleMs }` writes a selftest-observation/v1 stream of this run (include/observation.mjs,
    // module.md "Observation"). Off unless given; a refusal, or a stream that could not be written, is a FAIL `(observe)`.
    let running = false;
    async function run(options = {}) {
        if (running) return [{ test: "(suite-busy)", pass: false, ms: 0, error: "A selftest suite is still running on this thread" }];
        running = true;
        const { phaseRunId, observe, ...rest } = options;
        const observeFailure = (error) => ({ test: "(observe)", pass: false, ms: 0, error });
        const ordered = ORDERED_PHASES.includes(options.phase);
        if (options.phase === "lead" && phaseRunId && phaseRun?.id !== phaseRunId) phaseRun = { id: phaseRunId, runId: ++runCount, spoiled: new Map() };
        const known = !ordered || (phaseRun !== null && phaseRun.id === phaseRunId);
        const runId = ordered && known ? phaseRun.runId : ++runCount;
        let observation = null;
        let results;
        let unwritten = null;
        try {
            if (!known) {
                const error = "phase " + options.phase + " of run " + (phaseRunId || "(no id)") + " has no lead phase on this thread (it restarted, or another run began)";
                return [{ test: "(phase-run)", pass: false, ms: 0, error }];
            }
            if (!loaded()) await load();
            if (observe !== undefined) {
                observation = openObservation(observe);
                if (observation.error) return [observeFailure(observation.error)];
            }
            results = await execute({ ...rest, runId, observation, spoiled: ordered ? phaseRun.spoiled : undefined });
        } finally {
            await orphans.wait(
                orphans.alive().filter((o) => o.runId === runId),
                options.signal,
            );
            if (observation?.close) unwritten = await observation.close();
            running = false;
        }
        return unwritten === null ? results : [...results, observeFailure(unwritten)];
    }

    // `inFlight()` — the tests running now and the orphans past their deadline, `[{ key, ms, overdue }]`.
    // Diagnostic only: tester@dev's progress heartbeat and overrun report read it.
    function inFlight() {
        const now = Date.now();
        const current = runs.filter((r) => r.end === null).map((r) => ({ key: r.key, ms: now - r.start, overdue: false }));
        return [...current, ...orphans.alive().map((o) => ({ key: o.key, ms: now - o.timedOutAt, overdue: true }))];
    }

    // `active()` — the running test's key, or false. Diagnostic only: it names
    // which test is running, it never decides anything. The routing decision has
    // exactly one reader, `ß.selftestRoute`, and every logging sink asks THAT.
    function active() {
        const key = ß.context()?.logTest;
        return typeof key === "string" && key !== "" ? key : false;
    }

    // `probe(fn)` — run `fn` with the scope STILL ACTIVE but its lines routed to
    // the OPERATIONAL destination, tagged with the test key.
    //
    // This is how a test asserts on a real sink rather than on the test sink: log
    // persistence (`log-databases/principal-routing` reads the row it provoked out
    // of `system.logs`), socket delivery, an extender's own behaviour. The
    // predecessor shape was `exit()`, which LEFT the scope — and a line emitted
    // outside the scope is indistinguishable from operational output, so a probe
    // could masquerade as production activity and nothing could tell the two apart
    // afterwards. Keeping the scope and moving only the DESTINATION means a probe
    // line is always attributable; `active()` is never false during a test.
    //
    // `logTestProbe` is carried by ß.context exactly like `logTest`, so a probe
    // that enters a context of its own (an identity switch, an RPC) stays a probe.
    async function probe(fn = () => {}) {
        return await ß.context.run({ ...ß.context(), logTestProbe: true }, fn);
    }

    // Expected-error capture. Runs `fn`
    // with a `logCapture` sink on the async context: đ reports and the red
    // loggers (err/error) fired within that context are COLLECTED instead of
    // written to the operational log, so a selftest can exercise a failure
    // path and assert the emitted error without polluting project.log (and
    // without weakening the production logging). Returns { result, errors }
    // where each entry is { source: "đ"|"logger", error?, args }. If `fn`
    // throws, the suppressed reports are replayed to the real log first —
    // a failing test must not hide its own diagnostics.
    // Scope is the async context, not a time window: concurrent work on the thread
    // is not collected. Work the capture's chain runs on behalf of a session born
    // outside it (a push to a browser socket) is not collected either, because the
    // session stores are authoritative for the sink (see ß.context.mjs, the carry).
    async function captureErrors(fn) {
        const errors = [];
        try {
            const result = await ß.context.run({ ...ß.context(), logCapture: errors }, fn);
            return { result, errors };
        } catch (e) {
            for (const entry of errors) đ(entry.error || new Error("captured: " + String((entry.args || []).join(" "))), ...(entry.args || []));
            throw e;
        }
    }

    // `redLines()` — what the running test has let reach the operational log so far. A test that declares
    // its expected error asserts this empty, so its pass also says nothing else leaked.
    const redLines = () => runningRedLines("peek");

    // `isolated()` — a fresh, empty registry with its own lease and the same scheduler: how the
    // runner's own selftests drive it without running the thread's suite.
    return {
        tests,
        register,
        serialModule,
        serialModules,
        discover,
        load,
        pending: () => pending.map((entry) => entry.module + "/" + entry.name),
        run,
        plan,
        inventory,
        duplicates: () => [...duplicates],
        features: FEATURES,
        orderedPhases: ORDERED_PHASES,
        requests,
        skip,
        note,
        running: () => running,
        inFlight,
        active,
        overlapping,
        probe,
        captureErrors,
        redLines,
        fixtures,
        expectWrite,
        registerDocumentIds,
        observer,
        isolated: createRegistry,
    };
}

export default function () {
    return createRegistry();
}
