// @DOC Selftest loader import contract: in production mode discover() imports no test file and the first run imports them; a file that fails to import is a FAIL entry and one captured red line, never a stopped thread.
//
// The production boot cannot run in a development drive, so this drives the loader's own per-directory step,
// ß.selftest.discover (what the selftest loader's module.mjs calls with `production: ß.PROD`), on a scratch selftest
// directory with both modes. The fixtures are written at run time, so the source tree holds no broken .mjs file.
// Each mode gets its own directory: Node caches a module by URL, a failed one included.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

export const isolated = "an isolated registry and its own scratch directory under runtime/temporary; it imports only its own fixture URLs and changes no process-wide state";

const FIXTURES = {
    "good.mjs": 'import fs from "node:fs";\nfs.appendFileSync(new URL("./imported.log", import.meta.url), "good\\n");\nexport default async function () {}\n',
    "missing.mjs": 'import "./does-not-exist.mjs";\nexport default async function () {}\n',
    "syntax.mjs": "export default async function ( {\n",
    "throws.mjs": 'throw new Error("fixture top-level failure");\nexport default async function () {}\n',
};
const BROKEN = ["missing", "syntax", "throws"];

function fixture(root, mode) {
    const tests = path.join(root, mode, "selftest");
    fs.mkdirSync(tests, { recursive: true });
    for (const [file, source] of Object.entries(FIXTURES)) fs.writeFileSync(path.join(tests, file), source);
    const log = path.join(tests, "imported.log");
    return { tests, imports: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean).length : 0) };
}

// The four results of one run: the good test passes, each broken file is a FAIL naming the import failure.
function assertVerdicts(results, module, mode) {
    const by = Object.fromEntries(results.map((r) => [r.test, r]));
    assert.equal(by[module + "/good"]?.pass, true, mode + ": the good test passes beside the broken ones: " + JSON.stringify(results));
    for (const name of BROKEN) {
        const entry = by[module + "/" + name];
        assert.equal(entry?.pass, false, mode + ": " + name + " is a FAIL entry: " + JSON.stringify(entry));
        assert.match(entry.error, new RegExp("^selftest file selftest/" + name + "\\.mjs failed to import: "), mode + ": " + name);
    }
    assert.equal(results.length, 4, mode + ": one result per file");
}

// One red line per broken file, captured, each naming its file.
function assertLogged(errors, mode) {
    const lines = errors.map((e) => (e.args || []).join(" "));
    assert.equal(lines.length, BROKEN.length, mode + ": one red line per broken file: " + JSON.stringify(lines));
    for (const name of BROKEN) {
        const logged = lines.some((line) => line.includes("selftest/" + name + ".mjs failed to import"));
        assert.ok(logged, mode + ": " + name + " is logged: " + JSON.stringify(lines));
    }
}

export default async function () {
    const module = this.module;
    const keys = Object.keys(FIXTURES)
        .map((file) => module + "/" + file.slice(0, -4))
        .sort();
    fs.mkdirSync(ß.RUNTIME.temporary, { recursive: true });
    const root = fs.mkdtempSync(path.join(ß.RUNTIME.temporary, "deferred-import-"));
    try {
        // Production: discovery imports nothing, so a broken file cannot stop the thread at boot.
        const prod = fixture(root, "production");
        const deferred = ß.selftest.isolated();
        await deferred.discover({ dir: prod.tests, module, loader: "selftest", context: this, production: true });
        assert.equal(prod.imports(), 0, "production: no test file was imported by discover()");
        assert.equal(deferred.tests.size, 0, "production: nothing registered before a run");
        assert.deepEqual([...deferred.pending()].sort(), keys, "production: every file waits for load()");
        assert.deepEqual(deferred.plan(), [], "production: plan() reads only imported tests");

        // The first run imports them (the selftest CLI path) and reports each failure as its own FAIL.
        const first = await ß.selftest.captureErrors(() => deferred.run({ concurrency: 1 }));
        assertVerdicts(first.result, module, "production");
        assertLogged(first.errors, "production");
        assert.equal(prod.imports(), 1, "production: the first run imported the good file once");
        assert.deepEqual(deferred.pending(), [], "production: nothing left deferred after the run");
        await deferred.load();
        assert.equal(prod.imports(), 1, "production: a second load() imports nothing");

        // Development: discovery imports at once, with the same fault isolation.
        const dev = fixture(root, "development");
        const eager = ß.selftest.isolated();
        const boot = await ß.selftest.captureErrors(() => eager.discover({ dir: dev.tests, module, loader: "selftest", context: this, production: false }));
        assertLogged(boot.errors, "development");
        assert.equal(dev.imports(), 1, "development: discover() imported the good file");
        assert.deepEqual([...eager.tests.keys()].sort(), keys, "development: every file is registered at discovery");
        assert.deepEqual(eager.pending(), [], "development: nothing deferred");
        assertVerdicts(await eager.run({ concurrency: 1 }), module, "development");

        assert.deepEqual(ß.selftest.pending(), [], "this thread has nothing deferred once a run started");
        assert.deepEqual(ß.selftest.redLines(), [], "every provoked red line was captured");
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
}
