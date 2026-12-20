// @DOC Runs the dependency drift watch (npm run/drift) for every loaded module that declares Vue-build packages in a vue.sh — after the builds, so registry/GitHub latency never delays a build.
//
// Mechanism: not part of boot (@vue-modules/npm/module.md, Orchestration): it is the recorder a scheduled
// update job calls. The package list is read here from the module's own vue.sh, the file
// @boilerplate/tooling/dependencies.mjs prepares the frontend tree from, by the same rule (`declarations`):
// every non-flag token of an `npm install|i|add` line, as written.
import path from "node:path";
import { promises as fs } from "node:fs";

function declaredSpecs(content) {
    const specs = [];
    for (const raw of content.split("\n")) {
        const match = /^npm\s+(?:install|i|add)\s+(.*)$/.exec(raw.trim());
        if (!match) continue;
        for (const token of match[1].split(/\s+/).filter(Boolean)) if (!token.startsWith("-")) specs.push(token);
    }
    return specs;
}

export default async function () {
    const directory = path.resolve(ß.RUNTIME.root, "vue");
    let modules = 0;
    let drifts = 0;

    for (const module of [...ß.modules()].sort()) {
        const context = ß.ModuleManager.getModuleContext(module);
        if (!context.files.includes("vue.sh")) continue;
        const moduleDir = path.join(context.repository, context.collection, context.module);
        try {
            const packages = declaredSpecs(await fs.readFile(path.join(moduleDir, "vue.sh"), "utf8"));
            if (packages.length === 0) continue;
            const result = await this.drift({ module, packages, directory, moduleDir });
            modules += 1;
            drifts += result.drifts.length;
        } catch (e) {
            đ(e, { module, stage: "dependency-drift" });
        }
    }

    if (drifts === 0) this.msg(`dependency-drift: ${modules} modules checked, all versions match their records`);
    else this.notice(`¤¤&en dependency-drift: ${drifts} drift event(s) across ${modules} modules — see the per-module dependency-changelog.md files ¤¤&hu dependency-drift: ${drifts} eltérés ${modules} modulban — lásd a modulonkénti dependency-changelog.md fájlokat ¤¤`);
}
