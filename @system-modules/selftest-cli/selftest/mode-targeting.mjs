// @DOC Regression test for @dev/@prod mode targeting: the file-suffix resolver and the module-folder
// gate. Lives in a NON-gated module so it runs in BOTH modes and validates each mode's exclusion.
// Its mode invariants are name-free and run everywhere; the `tester@dev` leg runs only where that
// OPTIONAL fixture is offered by the deployment (registry union ∪ canonical sibling directory).
import fs from "node:fs";
import path from "node:path";

// The decision table for the optional `tester@dev` fixture, kept PURE so it can be pinned
// on every deployment — fixture present or not — by the scenario table below. Returns null
// when the observation is correct, otherwise the diagnostic.
//
// Row order inside a mode is most-specific-first: a fixture gated in development is also
// absent from the loaded registry, and "must not be gated" is the diagnosis, not the
// symptom. The messages themselves are the ones this test has always thrown.
// `loaded && gated` is impossible on a live thread (the live disjointness assertion below
// pins that for EVERY name), but the pure function is total, so it answers for that input
// too instead of silently reporting "ok".
function fixtureModeGate({ offered, loaded, gated, dev, prod }) {
    if (!offered) return null;
    if (loaded && gated) return "tester@dev is both loaded and gated — the two registries must be disjoint";
    if (dev) {
        if (gated) return "tester@dev must not be gated in development";
        if (!loaded) return "tester@dev must be loaded in development";
    }
    if (prod) {
        if (loaded) return "tester@dev must not be loaded in production";
        if (!gated) return "tester@dev must be gated in production";
    }
    return null;
}

// The self-pin: this test's own defect was an assertion it could not see itself get wrong
// (an unconditional fixture name). Every expected-fail row asserts a NON-null result AND
// its wording, so no row can pass vacuously.
const FIXTURE_GATE_SCENARIOS = [
    { what: "absent fixture, development", input: { offered: false, loaded: false, gated: false, dev: true, prod: false }, expect: null },
    { what: "absent fixture, production", input: { offered: false, loaded: false, gated: false, dev: false, prod: true }, expect: null },
    { what: "offered + loaded, development", input: { offered: true, loaded: true, gated: false, dev: true, prod: false }, expect: null },
    { what: "offered + gated, production", input: { offered: true, loaded: false, gated: true, dev: false, prod: true }, expect: null },
    { what: "offered but gated in development", input: { offered: true, loaded: false, gated: true, dev: true, prod: false }, expect: "must not be gated in development" },
    { what: "offered but loaded in production", input: { offered: true, loaded: true, gated: false, dev: false, prod: true }, expect: "must not be loaded in production" },
    { what: "offered, neither registry, development", input: { offered: true, loaded: false, gated: false, dev: true, prod: false }, expect: "must be loaded in development" },
    { what: "offered, neither registry, production", input: { offered: true, loaded: false, gated: false, dev: false, prod: true }, expect: "must be gated in production" },
    { what: "offered, both registries, development", input: { offered: true, loaded: true, gated: true, dev: true, prod: false }, expect: "must be disjoint" },
    { what: "offered, both registries, production", input: { offered: true, loaded: true, gated: true, dev: false, prod: true }, expect: "must be disjoint" },
];

export default async function modeTargeting() {
    const applies = ß.thread.fileSuffixApplies;
    if (typeof applies !== "function") throw new Error("ß.thread.fileSuffixApplies is missing");

    // File-level suffix resolution: empty + own-thread apply; mode tokens track the run mode; an
    // unknown thread name does not apply.
    if (applies(undefined) !== true) throw new Error("undefined suffix must apply");
    if (applies("") !== true) throw new Error("empty suffix must apply");
    if (applies(ß.THREAD) !== true) throw new Error("own thread name must apply");
    if (applies("dev") !== Boolean(ß.DEV)) throw new Error("'dev' token must track ß.DEV");
    if (applies("prod") !== Boolean(ß.PROD)) throw new Error("'prod' token must track ß.PROD");
    if (applies("__no_such_thread__") !== false) throw new Error("an unknown thread suffix must not apply");

    // Every gated module is, by construction, a mode-suffixed folder for the mode we are NOT in.
    // (Legitimate @prod modules gated in development are fine — this tolerates them.)
    const gated = ß.ModuleManager.getGatedModules();
    for (const g of gated) {
        if (g.mode !== "dev" && g.mode !== "prod") throw new Error("gated module " + g.module + " has a non-mode suffix '" + g.mode + "'");
        if (applies(g.mode)) throw new Error("gated module " + g.module + " has an applicable mode '" + g.mode + "' (it should have loaded)");
    }

    // The mirror on the loaded side, and equally name-free: nothing that LOADED may carry a mode
    // suffix for the mode we are not in. Keyed on lastIndexOf("@") exactly like the loader
    // (@boilerplate/core/module-manager.mjs:401-402), so a name whose last '@' introduces
    // something other than a mode token is ignored, as the loader ignores it.
    const loaded = ß.modules();
    for (const m of loaded) {
        const at = m.lastIndexOf("@");
        const mode = at >= 0 ? m.slice(at + 1) : "";
        if ((mode === "dev" || mode === "prod") && !applies(mode)) throw new Error("loaded module " + m + " carries the inapplicable mode '" + mode + "'");
    }
    // The two registries are disjoint by construction: a scanned module directory is either
    // gated (module-manager.mjs:404) or loaded (:426), never both, and gating is decided from
    // the module's own name suffix against the process-wide mode.
    for (const g of gated) if (loaded.includes(g.module)) throw new Error("module " + g.module + " is both gated and loaded");

    // Module-folder level, checked against a known @dev module (the tester fixtures/thread module):
    // gated + absent from ß.modules() in production, loaded in development. That fixture is
    // OPTIONAL — a valid deployment may uplink this collection module by module and never offer
    // it — so the leg runs only where the deployment offers it, on two independent legs:
    //   • the registries, which are EXACT for every directory the loader scanned (two outcomes
    //     per directory, with process.exit(72) the only other path) but blind to a directory it
    //     never reached; a fixture in EITHER registry is offered by definition, so an
    //     offered-but-wrongly-loaded or wrongly-gated fixture can never hide behind "absent";
    //   • the canonical sibling directory on disk, which is independent of the loader's
    //     bookkeeping but knows only this one location — it is what distinguishes "this
    //     deployment does not ship the fixture" from "the mode gate is broken".
    // Pin the decision table first: it is the part a future edit could get wrong silently.
    for (const row of FIXTURE_GATE_SCENARIOS) {
        const got = fixtureModeGate(row.input);
        if (row.expect === null && got !== null) throw new Error("fixtureModeGate(" + row.what + ") must accept, got '" + got + "'");
        if (row.expect !== null && (got === null || !got.includes(row.expect))) throw new Error("fixtureModeGate(" + row.what + ") must report '" + row.expect + "', got " + JSON.stringify(got));
    }
    const isGated = gated.some((g) => g.module === "tester@dev");
    const isLoaded = loaded.includes("tester@dev");
    // Any filesystem failure on the probed path — ENOENT, a dangling symlink, ELOOP, EACCES —
    // means "not offered", the same rule classifyEntry applies to a readdir entry
    // (module-manager.mjs:340-350, issue #014). An fs stack trace attributed to mode targeting
    // would be exactly the misdiagnosis this leg exists to remove.
    let offeredOnDisk;
    try {
        offeredOnDisk = fs.statSync(path.join(this.repository, this.collection, "tester@dev")).isDirectory();
    } catch {
        offeredOnDisk = false;
    }
    const offered = isGated || isLoaded || offeredOnDisk;
    if (!offered) {
        this.log("tester@dev not offered by this deployment — the optional fixture leg is skipped");
    } else {
        const diagnostic = fixtureModeGate({ offered, loaded: isLoaded, gated: isGated, dev: Boolean(ß.DEV), prod: Boolean(ß.PROD) });
        if (diagnostic !== null) throw new Error(diagnostic);
    }

    // File level (`fileSuffixApplies`, used by the run/store/hooks/config/rpc/aid/selftest loaders):
    // a @dev-suffixed loader file registers only in its mode. The worker owns a known @dev-gated
    // selftest file (basedata/selftest@worker/content-hash-index@dev.mjs → key "basedata/content-hash-index").
    if (ß.THREAD === "worker") {
        const key = "basedata/content-hash-index";
        const registered = ß.selftest?.tests?.has?.(key) === true;
        if (ß.PROD && registered) throw new Error("a @dev-suffixed selftest ('" + key + "') must not register in production");
        if (ß.DEV && !registered) throw new Error("a @dev-suffixed selftest ('" + key + "') must register in development");
    }

    // Directory level (`ß.thread.loadTargetDirectories`, a SEPARATE implementation from the file-level
    // resolver — used by run@dev/, hooks@prod/, … across every directory-scanning loader): the mode
    // directory is offered only in its own mode.
    const dirs = ß.thread.loadTargetDirectories("run").targets;
    if (ß.DEV && !dirs.has("run@dev")) throw new Error("development must scan run@dev/");
    if (ß.DEV && dirs.has("run@prod")) throw new Error("development must not scan run@prod/");
    if (ß.PROD && !dirs.has("run@prod")) throw new Error("production must scan run@prod/");
    if (ß.PROD && dirs.has("run@dev")) throw new Error("production must not scan run@dev/");
    // (module.mjs and vue@dev/vue@prod use their own inline ß.DEV/ß.PROD branches in loadModule /
    // vueTargetDirectories — the same mode signal, distinct code; not asserted here.)
}
