// @DOC Runs Vite build for a specific build and language — fingerprint-reused (with output-manifest verification), recoverably swapped, fail-fatal.
/* global performance */
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { build } from "vite";
import { BUILD_TARGET } from "../include/build-target.mjs";
import { prepareReleaseBuild } from "../include/release-build.mjs";
import vue from "@vitejs/plugin-vue";
import vuetify, { transformAssetUrls } from "vite-plugin-vuetify";

const MANIFEST = ".build-manifest.json";

// The builder implementation itself is a build input: a change to this file,
// the build plugins, or the pinned vite/plugin versions changes the output
// without changing the application tree. Hashed once per process.
const IMPLEMENTATION_FILES = [
    new URL(import.meta.url),
    new URL("../include/detagger.mjs", import.meta.url),
    new URL("../include/source-info.mjs", import.meta.url),
    new URL("../include/build-output.mjs", import.meta.url),
    new URL("../include/build-target.mjs", import.meta.url),
    new URL("../package-lock.json", import.meta.url),
];
let implementationChecksumCache = null;

async function implementationChecksum() {
    if (implementationChecksumCache) return implementationChecksumCache;
    const hash = createHash("sha256");
    // The path relative to this module, never the absolute one: the fingerprint must not depend on where the
    // instance stands, or a build cannot be reused by a copy of the same code under another root (the dynamic
    // stage instances, @boilerplate/documentation/stage-instances.md).
    const moduleRoot = new URL("../", import.meta.url).pathname;
    for (const url of IMPLEMENTATION_FILES) {
        hash.update(path.relative(moduleRoot, url.pathname));
        hash.update("\0");
        hash.update(await fs.readFile(url).catch(() => Buffer.alloc(0)));
        hash.update("\0");
    }
    implementationChecksumCache = hash.digest("hex");
    return implementationChecksumCache;
}

async function fileChecksum(file) {
    try {
        return createHash("sha256").update(await fs.readFile(file)).digest("hex");
    } catch {
        return "";
    }
}

export default async function ({ buildname, root, lang, release, ...args }) {
    const t0 = performance.now();
    const outDir = path.join(ß.RUNTIME.index, buildname, lang);
    const tmpDir = outDir + ".building";

    // call the build hooks
    const constants = await this.build({ build: true, buildname, root, lang, ...args });

    // ── Build fingerprint (content-addressed reuse) ──
    // Inputs, each hashed by content: the collected source tree (computed once per buildname, shared across
    // languages), the injected build constants, the language, the frontend lock and the builder implementation
    // (this file, the build plugins, the vite/plugin lock). An unchanged restart skips the Vite build entirely;
    // any input change rebuilds, and the log names which input it was.
    // Decision: the version files are NOT an input. Nothing reads them during a build, and everything of the
    // framework that shapes the output is already in the tree or the implementation hash. With them in, a
    // version bump alone rebuilt every application, and a copy of the same sources carrying another version
    // (a dynamic stage instance beside its base, @boilerplate/documentation/stage-instances.md) could never
    // reuse a build.
    if (!this.treeChecksums[buildname]) this.treeChecksums[buildname] = await this.run.treeChecksum({ root });
    const tree = this.treeChecksums[buildname];
    const inputs = {
        ...this.buildOutput.buildProfile(ß.MODE, process.env.NODE_ENV, ß.DEBUG),
        tree: tree.checksum,
        constants: createHash("sha256").update(JSON.stringify(constants)).digest("hex"),
        lang,
        lock: await fileChecksum(path.join(ß.RUNTIME.root, "vue", "package-lock.json")),
        implementation: await implementationChecksum(),
    };
    const fingerprint = createHash("sha256").update(JSON.stringify(inputs)).digest("hex");

    // Reuse requires BOTH halves (include/build-output.mjs reuseDecision): the
    // input fingerprint (inputs unchanged) AND the output manifest (every
    // generated file still present, right size, right checksum — closed-world,
    // so a deleted chunk, a corrupted chunk or an injected extra file all force
    // a rebuild). Existing output files alone never justify reuse.
    const key = buildname + "/" + lang;
    const expected = release?.frontend[key];
    const decision = await this.buildOutput.reuseDecision({ outDir, fingerprint, inputs, expected: expected?.fingerprint === fingerprint ? expected : undefined, fsi: fs });
    if (decision.reuse) {
        this.msg("Vite build", buildname, lang, "reused (fingerprint + output manifest match)");
        return { reused: true, fingerprint, digest: decision.digest };
    }
    await fs.rm(tmpDir, { recursive: true, force: true });
    const promoted = await prepareReleaseBuild({ release, key, fingerprint, inputs, tmpDir });
    let digest = promoted?.digest;

    const config = {
        root,
        mode: inputs.mode,
        plugins: [
            vue({
                template: { transformAssetUrls },
            }),
            // Buildroot MUST be the same string vite resolves ids against — i.e. the
            // realpath'd `root` above, not a fresh join off ß.RUNTIME.root. When the project is
            // reached through a symlink (e.g. /srv/D250-project -> /srv/D250), ß.RUNTIME.root keeps
            // the symlink path while vite emits realpath ids, so path.relative() escapes
            // the root and every component compiles with module === ".." — which the
            // channelio handler lookup then refuses as an unknown channel (`unknown_channel`).
            this.sourceInfo(root),
            this.detaggerPlugin(lang),
            vuetify({
                autoImport: true,
            }),
        ],
        resolve: {
            alias: {
                "@": root,
            },
            preserveSymlinks: true,
        },
        build: {
            // Build into a temporary sibling, validate, then swap recoverably —
            // the live output is never destroyed by a failing build.
            outDir: tmpDir,
            emptyOutDir: true,
            sourcemap: inputs.sourcemap,
            chunkSizeWarningLimit: 10000,
            target: BUILD_TARGET,
        },
        logLevel: "warn",
        define: {
            ß_BOILERPLATE: JSON.stringify({ ...constants, BUILD_ID: fingerprint }),
        },
    };

    if (!promoted?.reuse) {
        this.ntc("Vite build", buildname, lang, "building:", promoted?.reason || decision.reason);
        try {
            if (promoted) await fs.rm(tmpDir, { recursive: true, force: true });
            await fs.mkdir(tmpDir, { recursive: true });
            await fs.writeFile(path.join(ß.RUNTIME.root, "vue", buildname, "vite-config.json"), JSON.stringify(config, null, 4), "utf8");
            await build(config);
            // Validate before the swap: a "successful" Vite run without an entry
            // document is a broken bundle.
            if (!(await ß.fs.isFile(path.join(tmpDir, "index.html")))) {
                throw new Error("Vite completed without producing index.html for " + buildname + "/" + lang);
            }
            // Output manifest: every generated file with size + sha256, the reuse
            // check's ground truth on later boots.
            const outputs = await this.buildOutput.collectOutputs(tmpDir, fs);
            digest = this.buildOutput.outputDigest(outputs);
            await fs.writeFile(path.join(tmpDir, MANIFEST), JSON.stringify({ fingerprint, inputs, buildname, lang, inputFiles: tree.files, outputs, when: new Date().toISOString() }, null, 4), "utf8");
        } catch (err) {
            // A build failure must fail the BUILDER: throwing propagates into the
            // required bootstep, the thread exits non-zero before thread:ready,
            // and the dependent UI wave stays blocked (fail closed). The previous
            // output at outDir is untouched — preserved for rollback/diagnosis.
            await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
            this.error("Vite build failed", buildname, lang);
            throw err;
        }
    }

    // Recoverable replacement: displace the live output (kept under
    // var/index-previous for diagnosis; same-filesystem sibling fallback on
    // EXDEV), install the validated build, and roll the displaced output back
    // if the install fails — the public path is never left absent. A rollback
    // failure is a distinct recovery-required condition: the validated bundle
    // survives in tmpDir.
    const previousDir = path.join(ß.RUNTIME.reports, "index-previous", buildname, lang);
    await fs.rm(previousDir, { recursive: true, force: true });
    await fs.mkdir(path.dirname(previousDir), { recursive: true });
    await fs.mkdir(path.dirname(outDir), { recursive: true });
    await this.buildOutput.swapBuildOutput({
        outDir,
        tmpDir,
        previousDir,
        fsi: fs,
        onRecoveryRequired: ({ installError, rollbackError, displacedTo }) => {
            this.error("RECOVERY REQUIRED: Vite build install AND rollback failed for", buildname, lang,
                "— live output is ABSENT at", outDir,
                "; last good output preserved at", displacedTo,
                "; validated new bundle preserved at", tmpDir,
                "; install error:", installError.message,
                "; rollback error:", rollbackError.message);
        },
    });

    const totalSec = ((performance.now() - t0) / 1000).toFixed(1);
    this.ntc("Vite build", buildname, lang, promoted?.reuse ? "promoted (receipt verified) " + totalSec + "s" : totalSec + "s");

    // Live-refresh invalidation for already-running server threads. Best
    // effort by design: during a cold boot the UI threads are still blocked on
    // this builder and preload the fresh output from disk at their own boot
    // (index module, bootstep 4900) — a drop here is not an anomaly.
    const threads = [...new Set(ß.thread.list().filter((i) => ß.thread(i).roles?.servers?.build === buildname))];
    for (const thread of threads) ß.to(thread).emit("index:init", lang, { delivery: "if-running" });
    return { reused: Boolean(promoted?.reuse), fingerprint, digest };
}
