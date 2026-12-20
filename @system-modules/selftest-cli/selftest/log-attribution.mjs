// @DOC AC6 regression pin: a line logged INSIDE a selftest is classified as test output, a line logged OUTSIDE one is not.
//
// This is the mechanism the whole selftest-log-separation goal rests on, and it is
// the thing that stops the noise coming back: the next fixture someone writes is
// attributed by construction, not by anybody remembering to add its message to a
// list. Both directions are asserted, on the REAL files, on every thread.
//
// It lives here rather than beside `makeLogger` because `selftest/` directories are
// only reachable in `*-modules` collections — the selftest directory loader is
// registered by `@boilerplate-loaders/selftest/module.mjs`, and `registerModuleLoader`
// only inserts into the loader map (no retroactive scan), while the suffix order is
// general → loaders → modules. `@system-modules/selftest-cli` is non-gated, loads on
// every thread in every mode, and already owns the selftest-infrastructure tests.

import { readFileSync, existsSync } from "fs";

const projectLog = () => ß.RUN_LOG + "/project.log";
const testSink = (thread = ß.THREAD) => ß.RUN_LOG + "/threads/" + ß.STARTER + "." + thread + "/current/tests.log";

function contains(file, needle) {
    if (!existsSync(file)) return false;
    return readFileSync(file, "utf8").includes(needle);
}

// The one line carrying `needle`, or "" — so an assertion can read what the
// writer actually rendered instead of guessing at the separators.
function lineWith(file, needle) {
    if (!existsSync(file)) return "";
    return readFileSync(file, "utf8").split("\n").find((line) => line.includes(needle)) || "";
}

// `runtime/log/current/project.log` is not written directly: fd 1 goes to a `tee` process
// (`@boilerplate/starter.sh:37`), so the file lags a `writeSync`. Every POSITIVE
// assertion about it waits; every NEGATIVE one is ordered AFTER a positive on the
// same pipe, so "not there" cannot be satisfied by lag alone.
async function appearsIn(file, needle, ms = 8000) {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
        if (contains(file, needle)) return true;
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return false;
}

export default async function logAttribution() {
    const stamp = ß.THREAD + "-" + process.pid + "-" + Date.now();

    // ── 1. INSIDE a test: the guard classifies, and the line lands in the sink ──
    const route = ß.selftestRoute();
    if (route === false) throw new Error("inside a selftest ß.selftestRoute() must return a route, got false");
    if (route.key !== "selftest-cli/log-attribution") throw new Error("the route must name the running test, got " + route.key);
    if (route.probe !== false) throw new Error("an ordinary test line must not be a probe route");

    const inside = "selftest-attribution-inside-" + stamp;
    ß.ntc(inside);
    if (!contains(testSink(), inside)) throw new Error("a line logged inside a selftest did not reach " + testSink());

    // ── 2. The marker survives the two context transitions that used to drop it ──
    // A nested identity switch and a privilege elevation are what a permission
    // probe, a socket handler and a system-declaring test do all the time.
    await ß.context.run({ user_id: "attribution-probe", permissions: {}, groups: [] }, async () => {
        const nested = ß.selftestRoute();
        if (nested === false || nested.key !== route.key) throw new Error("a nested ß.context.run dropped the selftest marker");
    });
    await ß.context.runAsSystem(async () => {
        const elevated = ß.selftestRoute();
        if (elevated === false || elevated.key !== route.key) throw new Error("runAsSystem dropped the selftest marker");
        if (!ß.context.isSystem()) throw new Error("the marker carry broke the system context it rode into");
    });

    // ── 2b. A long test key is RENDERED short, never declassified ──────────────
    // `ß.selftest.register` builds the key from module + "/" + name with no length
    // constraint, so the next test someone writes can exceed the guard's rendering
    // cap. The cap once returned `false` for those, which silently declassified a
    // valid test and put every one of its lines in the operational log — the exact
    // "the next selftest someone writes is not on the list" failure AC1 forbids.
    // The frame is server-side and this test owns it: the key is set on our own
    // context, which is where a longer real one would come from too.
    const longKey = "selftest-cli/" + "l".repeat(200);
    const longLine = "selftest-attribution-longkey-" + stamp;
    await ß.context.run({ logTest: longKey }, async () => {
        const long = ß.selftestRoute();
        if (long === false) throw new Error("a registered test whose key exceeds the rendering cap was declassified — every line it logs would be indistinguishable from operational output");
        if (long.key.length > 120) throw new Error("the rendered test key is unbounded (" + long.key.length + " chars) — a prefix is not a place for unbounded text");
        if (!longKey.startsWith(long.key.replace(/…$/, ""))) throw new Error("the bounded key does not name the test it was derived from: " + long.key);
        if (ß.selftest.active() !== longKey) throw new Error("ß.selftest.active() must keep reporting the full key it was given");
        ß.ntc(longLine);
    });
    if (!contains(testSink(), longLine)) throw new Error("a line logged under an over-long test key did not reach " + testSink());

    // ── 3. probe(): operational destination, attribution retained ──
    const probed = "selftest-attribution-probe-" + stamp;
    await ß.selftest.probe(async () => {
        const p = ß.selftestRoute();
        if (p === false) throw new Error("probe() must keep the selftest scope ACTIVE");
        if (p.probe !== true) throw new Error("probe() must mark the route as a probe");
        if (ß.selftest.active() !== route.key) throw new Error("probe() must not shed the test's identity");
        ß.ntc(probed);
    });
    if (!await appearsIn(projectLog(), probed)) throw new Error("a probe line did not reach the operational log");
    if (contains(testSink(), probed)) throw new Error("a probe line was diverted to the test sink");
    // Ordered AFTER the wait above: `inside` was written to fd 1 BEFORE `probed`, so
    // if it had gone to the operational log it would already be visible there.
    if (contains(projectLog(), inside)) throw new Error("a line logged inside a selftest reached the operational log " + projectLog());
    // Same ordering argument for the over-long key: it was written to fd 1 before
    // `probed`, so its absence here is a fact about routing, not about tee lag.
    if (contains(projectLog(), longLine)) throw new Error("a line logged under an over-long test key reached the operational log — the rendering cap must bound the tag, not the classification");
    if (!lineWith(projectLog(), probed).includes("test: " + route.key)) {
        throw new Error("a probe line reached the operational log UNATTRIBUTED — a probe that cannot be told from production output is the defect probe() replaced exit() to avoid. Line: " + lineWith(projectLog(), probed).slice(0, 200));
    }

    // ── 4. The scope ends where the test ends ──────────────────────────────────
    // Asserted through ß.context directly: after this test returns, the runner's
    // frame is the only thing holding the marker, and nothing here can outlive it.
    if (ß.context().logTestProbe === true) throw new Error("probe() leaked its flag past its own callback");

    // ── 5. fd 2 is NEVER diverted ──────────────────────────────────────────────
    // The goal's constraint: `verify.sh` fails a boot on a red line in project.log,
    // so a red produced inside a test must stay where the scanner looks. Asserted
    // as a property of the FILE rather than by provoking a red (which would fail
    // the very scan this protects): no red ANSI escape may exist in the sink, on
    // any thread, for the whole boot. `captureErrors` is the mechanism for an
    // EXPECTED red and it writes nothing anywhere; an unexpected one is a failure
    // and belongs in front of the scanner.
    const sink = testSink();
    if (existsSync(sink)) {
        const body = readFileSync(sink, "utf8");
        // eslint-disable-next-line no-control-regex
        const reds = body.split("\n").filter((line) => /\x1b\[(31|91)m/.test(line));
        if (reds.length > 0) throw new Error("the selftest sink holds " + reds.length + " RED line(s) — fd 2 must never be diverted, or verify.sh can no longer see a failure raised inside a test. First: " + reds[0].slice(0, 200));
    }

    // ── 6. OUTSIDE any test: the boot witness ──────────────────────────────────
    // The negative half of AC6, taken at a vantage the runner does not own —
    // `module.mjs` load, which precedes the tester thread by construction. Each leg
    // fails for the reason it names.
    const witness = this.attributionWitness;
    if (witness === null || witness === undefined) throw new Error("the boot witness was not recorded — selftest-cli/module.mjs did not run");
    if (witness.route !== false) throw new Error("at module load, outside any test, ß.selftestRoute() answered " + JSON.stringify(witness.route) + " — the guard classifies ordinary lines as test output");
    if (witness.active !== false) throw new Error("at module load, outside any test, ß.selftest.active() answered " + JSON.stringify(witness.active));
    if (!await appearsIn(projectLog(), witness.token)) throw new Error("the boot witness line did not reach the operational log");
    // Not vacuous: the sink is opened with "w" on the FIRST test line of the
    // process, so a boot line that had been misrouted would have opened and
    // written the file BEFORE any truncation, and would still be in it here.
    if (contains(sink, witness.token)) throw new Error("a line logged outside any test was diverted into the selftest sink");
}
