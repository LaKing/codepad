// @DOC Vite build system and dev server setup
import { promises as fs } from "node:fs";
import path from "node:path";
import { createServer } from "vite";
import vue from "@vitejs/plugin-vue";
import vuetify, { transformAssetUrls } from "vite-plugin-vuetify";
// Build plugins live in our own include/ (this module-init file may use ./include/). We expose them on
// the vite context so run@builder/{build,serve} read this.detaggerPlugin / this.sourceInfo instead of
// climbing ../include/ from a non-module-init file.
import detaggerPlugin from "./include/detagger.mjs";
import sourceInfo from "./include/source-info.mjs";
import * as buildOutput from "./include/build-output.mjs";
import { releaseBuilds } from "./include/release-build.mjs";

async function buildSystem() {
    const vite = this.impose(ß.hooks.vite);
    const VAR = await fs.realpath(ß.RUNTIME.root);
    const release = ß.PROD ? await releaseBuilds(VAR) : null;
    const frontend = {};

    const buildnames = [
        ...new Set(
            ß.thread
                .list()
                .map((i) => ß.thread(i))
                .filter((o) => o.roles?.servers?.build)
                .map((o) => o.roles.servers.build),
        ),
    ];

    // Do NOT remove ./index wholesale — previous outputs are the reuse
    // baseline (run@builder/build.mjs skips a build whose fingerprint and
    // validated output manifest match) and the fail-closed fallback (a failing
    // build leaves the last good output untouched). Only prune output
    // directories whose buildname no longer exists.
    try {
        for (const entry of await fs.readdir(path.resolve(ß.RUNTIME.index), { withFileTypes: true })) {
            if (!entry.isDirectory()) continue;
            if (buildnames.includes(entry.name)) continue;
            await fs.rm(path.resolve(ß.RUNTIME.index, entry.name), { recursive: true, force: true });
            this.ntc("pruned stale build output:", entry.name);
        }
    } catch (err) {
        if (err.code !== "ENOENT") throw err; // no ./index yet — first build
    }

    this.bootstep(4000).register(async () => {
        await this.run.npm_install();
    });

    this.bootstep(4500).register(async () => {
        for (const buildname of buildnames) {
            const root = path.join(VAR, "vue", buildname);
            await fs.rm(root, { recursive: true, force: true });
            await fs.mkdir(root, { recursive: true });
            await this.run.collect({ buildname, root });
            await vite({ build: true, buildname, root });
            await this.run.uplink({ buildname, root });
            // Published here, for tooling/dependency-graph.mjs, because a boot step runs before seal(ß) in
            // @boilerplate/thread.mjs; after it the binding is read-only and Object.isFrozen(ß) still says false.
            ß.frontendDependencies = await this.run.frontendDependencies({ buildname, root });
        }
    });

    this.bootstep(8000).register(async () => {
        // dev server
        const buildname = ß.VITE_SERVE_BUILDNAME || buildnames[0];
        const root = await fs.realpath(path.join(VAR, "vue", buildname));
        if (ß.DEV) await this.run.serve({ buildname, root, lang: ß.DEFAULT_LANG });
    });

    // Each independent build gets its own measured boot step. A slow language
    // remains visible; several healthy builds no longer share one 60s timer.
    for (const buildname of buildnames) {
        const build = ß.thread(buildname).build || {};
        const languages = build.languages || ß.LANGUAGES;
        for (const lang of Object.keys(languages)) {
            this.bootstep(8100).register(async () => {
                const root = await fs.realpath(path.join(VAR, "vue", buildname));
                /* global global */
                if (global.gc) global.gc();
                const { fingerprint, digest } = await this.run.build({ buildname, root, lang, ...build, release });
                frontend[buildname + "/" + lang] = { fingerprint, digest };
            }, { stepname: "Vite build " + buildname + "/" + lang });
        }
    }
    // An attempt has no evidence until every declared build and language succeeded.
    this.bootstep(8200).register(async () => fs.writeFile(path.join(ß.BPLOG, "frontend.json"), JSON.stringify(frontend)));
}

// Every boot collects the current inputs and hands each build/language to the
// per-build decision in run@builder/build.mjs (input fingerprint + verified
// output manifest → reuse; anything else → rebuild, keeping the last good
// output if the rebuild fails). There is deliberately NO boot-level skip: an
// "all entry pages exist" gate here once bypassed that decision whenever
// outputs existed, so a deployment that preserves runtime/ kept serving its
// first build after every later frontend change.
export default async function () {
    // Only the builder thread runs the boot-time build pipeline; sibling builder-role threads
    // (such as lifecycle:"manual" vite-hmr) ingress this module's helpers and plugins without
    // pruning runtime/index or running production builds.
    if (ß.THREAD === "builder") await buildSystem.call(this);

    return {
        drift: this.impose(this.ingress(ß.module.npm).run.drift),
        build: this.impose(ß.hooks.build),
        runtimeTransform: this.impose(this.ingress(ß.module.boilerplate).run.runtimeTransform),
        detaggerPlugin,
        sourceInfo,
        // Vite dev-server factory + standard plugins, exposed so @vue-modules/vite-hmr reuses
        // this module's Vite installation without duplicating node_modules.
        createDevServer: createServer,
        vuePlugin: () => vue({ template: { transformAssetUrls } }),
        vuetifyPlugin: () => vuetify({ autoImport: true }),
        // Output-manifest + recoverable-swap helpers (include/build-output.mjs);
        // run@builder/build.mjs reads this.buildOutput.* instead of climbing include/.
        buildOutput,
        // Per-buildname collected-tree checksums, computed once per boot and
        // shared by every language's build fingerprint (run@builder/build.mjs).
        treeChecksums: {},
    };
}
