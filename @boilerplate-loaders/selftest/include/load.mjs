// @DOC Selftest file discovery and import — lists a selftest directory's test files, imports one without stopping the thread, reads its declarations and registers it
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

// Mechanism: ß.selftest.mjs imports this file, and selftest-cli's expected-errors-child harness loads that file with
// a minimal ß and no framework. Nothing here may read ß at the top level, only inside a function.

// A `serial` declaration is its reason, a non-empty string, so the justification stays beside the
// code. Anything else is reported and still counts as serial: running a test that asked to run
// alone beside others would turn a declaration typo into a flaky suite.
export function reasonOf(serial, where, context) {
    if (typeof serial === "string" && serial.trim()) return serial.trim();
    context.err("selftest: `serial` must be a non-empty reason string, in " + where + " — treated as serial");
    return "(no reason given)";
}

// An `isolated` declaration (its reason) lets the tester run the test beside every thread's other
// isolated tests (phase 1 of the tester@dev run, include/suiteLanes.mjs): the test uses only
// resources private to it — its own scratch root, daemon, socket or ephemeral port — changes no
// process-wide state and depends on no other test. A group test (selftest@servers) may declare it
// when its reason also covers its own runs on several threads at once. An unsuffixed selftest/
// test or a serial/destructive one cannot be isolated: a refused declaration is reported and the
// test stays in the exclusive phase.
function isolatedOf(isolated, { loader, serial, destructive, where }, context) {
    if (isolated === undefined) return false;
    const refuse = (why) => (context.err("selftest: `isolated` refused in " + where + " — " + why + "; the test runs in the exclusive phase"), false);
    if (typeof isolated !== "string" || !isolated.trim()) return refuse("it must be a non-empty reason string");
    if (loader === "selftest") return refuse("an unsuffixed selftest/ test runs on every thread");
    if (serial !== undefined || destructive === true) return refuse("a serial or destructive test is not isolated");
    return isolated.trim();
}

// A `benchmark` declaration (its reason) marks a test whose purpose is a measurement, not a
// verdict: the boot run skips it, `--benchmarks` (tests.sh, so verify.sh --live) runs it. Its
// functional assertions belong in an ordinary test beside it, so skipping it loses no verdict.
function benchmarkOf(benchmark, where, context) {
    if (benchmark === undefined) return false;
    if (typeof benchmark === "string" && benchmark.trim()) return benchmark.trim();
    context.err("selftest: `benchmark` must be a non-empty reason string, in " + where + " — treated as a benchmark");
    return "(no reason given)";
}

// A `heavy` declaration (its reason, normally the measured time) marks a verdict test too slow for the
// per-issue module run: `--skip-heavy` (devpanel's modules tier, stage-module-selftest.sh) reports it skipped
// with this reason; the boot run, tests.sh and every run without the flag still run it. Unlike `benchmark`
// it decides correctness, so it is never left out of the full suite; there the scheduler starts its group
// early (include/schedule.mjs).
function heavyOf(heavy, where, context) {
    if (heavy === undefined) return false;
    if (typeof heavy === "string" && heavy.trim()) return heavy.trim();
    context.err("selftest: `heavy` must be a non-empty reason string, in " + where + " — treated as heavy");
    return "(no reason given)";
}

// A `treeWide` declaration (what of the tree it walks and what fails it) marks a guard whose subject is the
// whole source tree, so a change in ANY module can turn it red. `{ includeTreeWide: true }` (CLI --tree-wide,
// which stage-module-selftest.sh sends in a module drive) holds it beside the filtered modules' tests unless it
// is also heavy or ownDriveOnly. A bad value still counts: a guard silently left out of every drive is the failure
// this prevents.
function treeWideOf(treeWide, where, context) {
    if (treeWide === undefined) return false;
    if (typeof treeWide === "string" && treeWide.trim()) return treeWide.trim();
    context.err("selftest: `treeWide` must be a non-empty string naming what of the tree it walks, in " + where + " — treated as tree-wide");
    return "(no scope given)";
}

// An `ownDriveOnly` declaration (its reason: the measured time and what covers a foreign change instead) keeps a
// tree-wide guard out of the module drives that do not select its module, because the guards those drives pull in
// share a ~20 s budget (module.md). It is never a skip: a drive of its own module, and every run without
// includeTreeWide, still runs it. A bad value still counts, as for `heavy`.
function ownDriveOnlyOf(ownDriveOnly, treeWide, where, context) {
    if (ownDriveOnly === undefined) return false;
    if (treeWide === undefined) context.err("selftest: `ownDriveOnly` is only meaningful beside `treeWide`, in " + where);
    if (typeof ownDriveOnly === "string" && ownDriveOnly.trim()) return ownDriveOnly.trim();
    context.err("selftest: `ownDriveOnly` must be a non-empty reason string, in " + where + " — treated as own drive only");
    return "(no reason given)";
}

// An `external` declaration (what the test needs from outside the instance, e.g. "an AI provider credential")
// marks a test that cannot pass without a provisioned secret or outbound network. On an ephemeral instance
// (ß.EPHEMERAL_INSTANCE, a dynamic stage instance) it is reported skipped with that need; everywhere else it runs
// as any test. Mark it only when the whole test depends on the outside resource, or its offline verdicts are lost.
function externalOf(external, where, context) {
    if (external === undefined) return false;
    if (typeof external === "string" && external.trim()) return external.trim();
    context.err("selftest: `external` must be a non-empty string naming what the test needs, in " + where + " — treated as external");
    return "(no need given)";
}

// A `once` declaration (its reason) on a role-group test (selftest@<role>/) runs it on ONE thread
// of that role, the first non-task thread holding the role in ß.thread.list() order, instead of on
// every member. Declare it only when the test drives private instances or stubs, so nothing it
// asserts depends on which thread runs it. Returns the representative thread name, or false.
function onceOf(once, { loader, where }, context) {
    if (once === undefined) return false;
    const refuse = (why) => (context.err("selftest: `once` refused in " + where + " — " + why + "; the test runs on every thread it targets"), false);
    if (typeof once !== "string" || !once.trim()) return refuse("it must be a non-empty reason string");
    const role = loader.startsWith("selftest@") ? loader.slice("selftest@".length) : "";
    if (!Object.hasOwn(ß.thread()?.roles || {}, role)) return refuse("only a selftest@<role>/ test runs on several threads");
    const representative = ß.thread.list().find((name) => {
        const definition = ß.thread(name);
        return Boolean(definition?.roles?.[role]) && definition.lifecycle !== "task" && definition.lifecycle !== "manual";
    });
    return representative || refuse("no non-task thread holds the " + role + " role");
}

// The test files of one selftest directory that apply to this thread, in listing order, as `{ name, file, url }`.
// <name>@<thread>.mjs or <name>.mjs — the name may contain dots (split only on the @thread suffix, never on
// internal dots, so foo.a.mjs and foo.b.mjs don't collide on "foo"; same footgun the document seeder hit).
// @boilerplate/tooling/reload-targeting.mjs (loaderFileSuffix) mirrors this parse.
export function listTests(dir) {
    const files = fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith(".mjs"))
        .map((entry) => entry.name);
    const tests = [];
    for (const file of files) {
        const base = file.slice(0, -4); // strip ".mjs"
        const at = base.indexOf("@");
        // @<thread> / @dev / @prod file-level targeting.
        if (!ß.thread.fileSuffixApplies(at >= 0 ? base.slice(at + 1) : "")) continue;
        tests.push({ name: at >= 0 ? base.slice(0, at) : base, file, url: pathToFileURL(path.join(dir, file)).href });
    }
    return tests;
}

// A thrown value as one line: it may be null, a string or an object whose message throws.
function messageOf(e) {
    try {
        return e instanceof Error ? e.message : String(e);
    } catch {
        return "(unprintable thrown value)";
    }
}

// Imports one discovered test file and registers it. Never throws: a file that fails to import (syntax error,
// missing import, top-level throw) is registered under its own key as a test that fails with the import error, and
// the module logs one red line naming it. `file` is `<loader>/<name>.mjs`, `context` the selftest loader's context
// for the module (its err logger).
// Decision: a native import, not `context.import`: core/import.mjs exits the process (13) on a failed import, so a
// broken test file would stop the thread, which is the failure this loader must not cause.
export async function importTest({ register }, { module, name, loader, file, url, context }) {
    let exports;
    try {
        // @import-reviewed url is a file listed by listTests() in a selftest directory: of a module, given by the selftest loader, or a test's scratch fixture
        exports = await import(url);
    } catch (e) {
        const message = messageOf(e);
        context.err("selftest: " + file + " failed to import, registered as a failing test: " + message);
        register({
            module,
            name,
            file,
            fn: async () => {
                throw new Error("selftest file " + file + " failed to import: " + message, { cause: e });
            },
        });
        return;
    }
    const { default: testfn, system, destructive, serial, isolated, benchmark, heavy, external, once, treeWide, ownDriveOnly } = exports;
    if (typeof testfn !== "function") {
        context.err("The default export is not a test function, for ./" + file);
        return;
    }
    register({
        module,
        name,
        file,
        system: system === true,
        destructive: destructive === true,
        serial: serial === undefined ? false : reasonOf(serial, file, context),
        isolated: isolatedOf(isolated, { loader, serial, destructive, where: file }, context),
        benchmark: benchmarkOf(benchmark, file, context),
        heavy: heavyOf(heavy, file, context),
        external: externalOf(external, file, context),
        once: onceOf(once, { loader, where: file }, context),
        treeWide: treeWideOf(treeWide, file, context),
        ownDriveOnly: ownDriveOnlyOf(ownDriveOnly, treeWide, file, context),
        // Bind the module context at call time, like the run loader does. The role opens
        // this.ingress.ontest; the code a test calls runs with that code's own context and keeps the ordinary rule.
        fn: async () => {
            const resource = ß.ModuleManager.getModuleContextForResource(module, file, { role: "test" });
            return await testfn.call(resource);
        },
    });
}
