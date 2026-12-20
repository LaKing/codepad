// @DOC Selftest: existing build outputs can never bypass the per-build checks. (1) module@builder.mjs runs the
// build pass unconditionally — no boot-level "all entry pages exist" gate (the stale-frontend regression:
// deployments preserving runtime/ served their first build forever). (2) reuseDecision
// (include/build-output.mjs) reuses only on fingerprint match + verified outputs: complete outputs without a
// manifest, complete outputs under a changed fingerprint, and corrupted outputs under a matching fingerprint
// all rebuild. (3) A miss names the input that differs, and the version files are no build input: a copy of
// the same sources under another version (a dynamic stage instance beside its base) must reuse the build.
// (4) An empty vue directory lists no module: git carries no empty directory, so a checkout and a deployment that
// kept one differed in the generated available-modules.mjs, a source file of every build.
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { buildProfile, collectOutputs, reuseDecision, MANIFEST } from "../include/build-output.mjs";

export const system = true;

// Minimal in-memory fs (readdir withFileTypes + readFile) — Map<absolutePath, Buffer>.
function memfs(initial) {
    const files = new Map(Object.entries(initial).map(([p, c]) => [p, Buffer.from(c)]));
    const under = (dir) => [...files.keys()].filter((p) => p.startsWith(dir + "/"));
    const enoent = (p) => Object.assign(new Error("ENOENT: " + p), { code: "ENOENT" });
    return {
        files,
        async readdir(dir) {
            const children = new Map();
            for (const p of under(dir)) {
                const rest = p.slice(dir.length + 1);
                children.set(rest.split("/")[0], rest.includes("/"));
            }
            if (children.size === 0) throw enoent(dir);
            return [...children].map(([name, isDir]) => ({ name, isDirectory: () => isDir, isFile: () => !isDir }));
        },
        async readFile(p) {
            if (!files.has(p)) throw enoent(p);
            return files.get(p);
        },
    };
}

const BUNDLE = { "/out/index.html": "<html>app</html>", "/out/assets/app.js": "console.log(1)" };

async function withManifest(fingerprint, inputs) {
    const fsi = memfs(BUNDLE);
    const outputs = await collectOutputs("/out", fsi);
    fsi.files.set("/out/" + MANIFEST, Buffer.from(JSON.stringify({ fingerprint, inputs, outputs })));
    return fsi;
}

function expectRebuild(what, decision, pattern) {
    if (decision.reuse !== false) throw new Error(what + ": must rebuild, got reuse");
    if (!pattern.test(decision.reason || "")) throw new Error(what + ": unexpected reason " + JSON.stringify(decision.reason));
}

export default async function () {
    // (1) No boot-level skip: the module init's only work before returning its context is the build pass, gated by
    // nothing but the thread identity (the manual vite-hmr thread holds the builder role and must not build).
    const source = await readFile(new URL("../module@builder.mjs", import.meta.url), "utf8");
    const init = source.slice(source.indexOf("export default async function () {"));
    const beforeReturn = init
        .slice(init.indexOf("{") + 1, init.indexOf("return {"))
        .replace(/^\s*\/\/.*$/gm, "")
        .trim();
    if (beforeReturn !== 'if (ß.THREAD === "builder") await buildSystem.call(this);') {
        throw new Error("module@builder.mjs must run buildSystem on the builder thread with no other condition before returning its context, found: " + JSON.stringify(beforeReturn.slice(0, 200)));
    }
    if (/index\.html/.test(source)) throw new Error("module@builder.mjs must not decide on entry-page existence (index.html)");

    // (2a) complete entry pages but no manifest (e.g. outputs from before manifests existed) → rebuild
    expectRebuild("outputs without manifest", await reuseDecision({ outDir: "/out", fingerprint: "f1", fsi: memfs(BUNDLE) }), /manifest/);

    // (2b) complete, verified outputs under a changed input fingerprint (the stale-frontend case) → rebuild
    expectRebuild("changed fingerprint", await reuseDecision({ outDir: "/out", fingerprint: "f2", fsi: await withManifest("f1") }), /fingerprint changed/);

    // (2c) matching fingerprint but a corrupted chunk → rebuild
    const corrupted = await withManifest("f1");
    corrupted.files.set("/out/assets/app.js", Buffer.from("console.log(9)"));
    expectRebuild("corrupted output", await reuseDecision({ outDir: "/out", fingerprint: "f1", fsi: corrupted }), /verification/);

    // (2d) unreadable manifest and a missing current fingerprint → rebuild
    const garbled = memfs({ ...BUNDLE, ["/out/" + MANIFEST]: "{not json" });
    expectRebuild("unreadable manifest", await reuseDecision({ outDir: "/out", fingerprint: "f1", fsi: garbled }), /manifest/);
    expectRebuild("missing fingerprint", await reuseDecision({ outDir: "/out", fingerprint: undefined, fsi: await withManifest(undefined) }), /fingerprint changed/);

    // (2e) unchanged inputs + intact outputs → reuse (unchanged builds stay fast)
    const reuse = await reuseDecision({ outDir: "/out", fingerprint: "f1", fsi: await withManifest("f1") });
    if (reuse.reuse !== true) throw new Error("unchanged inputs with intact outputs must be reused, got: " + JSON.stringify(reuse));

    const prod = buildProfile("production", "production", true);
    assert.deepEqual(prod, { mode: "production", isProduction: true, sourcemap: false });
    assert.deepEqual(buildProfile("development", "development", true), { mode: "development", isProduction: false, sourcemap: true });
    assert.equal(buildProfile("development", "development", false).sourcemap, false);
    assert.throws(() => buildProfile("production", "development", false), /NODE_ENV/);
    const check = async (stored) => reuseDecision({ outDir: "/out", fingerprint: "match", inputs: prod, fsi: await withManifest("match", stored) });
    assert.equal((await check(prod)).reuse, true);
    for (const profile of [undefined, {}, { ...prod, mode: "development" }, { ...prod, isProduction: false }, { ...prod, sourcemap: true }]) {
        expectRebuild("inconsistent profile", await check(profile), /manifest inputs/);
    }

    // (3a) a miss names exactly the inputs that differ; a manifest from before inputs were kept names none
    const named = await reuseDecision({ outDir: "/out", fingerprint: "f2", inputs: { tree: "t2", constants: "c1", lang: "en" }, fsi: await withManifest("f1", { tree: "t1", constants: "c1", lang: "en" }) });
    expectRebuild("named input", named, /^input fingerprint changed \(tree\)$/);
    expectRebuild("inputs unknown", await reuseDecision({ outDir: "/out", fingerprint: "f2", inputs: { tree: "t2" }, fsi: await withManifest("f1") }), /^input fingerprint changed$/);

    // (3b) the fingerprint is made of the named inputs only, and no version file is among them
    const builder = await readFile(new URL("../run@builder/build.mjs", import.meta.url), "utf8");
    const made = builder.slice(builder.indexOf("const inputs = {"), builder.indexOf("const decision ="));
    if (!/const fingerprint = createHash\("sha256"\)\.update\(JSON\.stringify\(inputs\)\)/.test(made)) throw new Error("build.mjs must hash exactly the named inputs into the fingerprint");
    if (/version/.test(made)) throw new Error("build.mjs must not make a version file a build input: a version bump alone would rebuild every application");

    // (4) the generated module list counts a module only when its vue directory holds a file
    const scanner = await readFile(new URL("../run@builder/frontendDependencies.mjs", import.meta.url), "utf8");
    const listed = scanner.slice(scanner.indexOf("const availableInBuild = new Set();"), scanner.indexOf("for (const dir of", scanner.indexOf("availableInBuild.add(module)")));
    if (!/if \(\(await walkDir\([^;]+\)\)\.length > 0\) availableInBuild\.add\(module\);/.test(listed)) throw new Error("frontendDependencies.mjs must list a module as available only when its vue directory holds a file");
    if ((listed.match(/availableInBuild\.add\(/g) || []).length !== 1) throw new Error("frontendDependencies.mjs must add to availableInBuild in one guarded place only");
}
