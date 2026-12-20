// @DOC Pins @boilerplate/tooling/reload-targeting.mjs to the live targeting rules on every thread, so the reload planner cannot drift from the loaders.
/* global ß */
//
// The planner asks "does thread T load suffix S?" for all threads at once, from definitions, outside the
// application; the loaders ask it of themselves at boot. This test runs on EVERY thread and compares
// the two for that thread: the directory rule with ß.thread.loadTargetDirectories, the file rule with
// ß.thread.fileSuffixApplies, over every thread name, role, role property and mode in the registry.
// The Vue and channel directories of a build are compared with the functions the builder and the channel loader ask, on
// the threads that load them (vueTargetDirectories on the builder, channelDirectories on the servers threads).
// The module entry targets are built inline in core/module-manager.mjs with no live accessor, so their
// literals are pinned instead (the precedent check-module-names.mjs keeps with the same file).

import { readFileSync } from "fs";
import path from "path";
import { pathToFileURL } from "url";

export default async function reloadPlanAgreement() {
    const tooling = path.join(ß.CWD, "@boilerplate/tooling/reload-targeting.mjs");
    const { appliesChannel, appliesDir, appliesFile, frontendBuilds, threadFacets } = await import(pathToFileURL(tooling).href);
    const dev = ß.DEV === true;
    const own = ß.thread();
    const candidates = new Set(["dev", "prod", "no-such-thread-probe"]);
    for (const name of ß.thread.list()) {
        candidates.add(name);
        const { roles, properties } = threadFacets(ß.thread(name));
        roles.forEach((r) => candidates.add(r));
        properties.forEach((p) => candidates.add(p));
    }
    const targets = ß.thread.loadTargetDirectories("run").targets;
    const disagreements = [];
    for (const suffix of candidates) {
        const live = targets.has("run@" + suffix);
        if (appliesDir(suffix, ß.THREAD, own, dev) !== live) disagreements.push("directory run@" + suffix + ": live " + live);
        const liveFile = ß.thread.fileSuffixApplies(suffix);
        if (appliesFile(suffix, ß.THREAD, dev) !== liveFile) disagreements.push("file x@" + suffix + ".mjs: live " + liveFile);
    }
    if (!appliesDir("", ß.THREAD, own, dev) || !targets.has("run")) disagreements.push("the unsuffixed directory must load everywhere");
    const threads = Object.fromEntries(ß.thread.list().map((name) => [name, ß.thread(name)]));
    const builds = new Set(
        Object.values(threads)
            .map((definition) => definition.roles?.servers?.build)
            .filter(Boolean),
    );
    const names = [...candidates];
    const funOf = (module) => (ß.modules().includes(module) ? (ß.ModuleManager.getModuleContext(module).fun ?? {}) : {});
    const { vueTargetDirectories } = funOf("vite");
    if (vueTargetDirectories) {
        for (const build of builds) {
            const live = vueTargetDirectories(build);
            for (const dir of ["vue", ...names.map((n) => n + ".vue"), ...[...builds].map((b) => b + ".vue"), ...names.map((n) => "vue@" + n)]) {
                if (frontendBuilds(dir, threads, dev).includes(build) !== live.includes(dir))
                    disagreements.push("build " + build + ", directory " + dir + ": live " + live.includes(dir));
            }
        }
    }
    const { channelDirectories } = funOf("channelio");
    if (channelDirectories && own.roles?.servers) {
        // The fallback build is the channel loader's own (store@servers/socketiers.mjs).
        const live = channelDirectories(own.roles.servers.build || "landingpage");
        for (const dir of ["channel", ...[...builds, ...names].map((n) => n + ".channel"), ...names.map((n) => "channel@" + n)]) {
            if (appliesChannel(dir, own, threads) !== live.includes(dir)) disagreements.push("channel directory " + dir + ": live " + live.includes(dir));
        }
    }
    if (disagreements.length > 0) throw new Error("reload-targeting.mjs disagrees with the live rules on " + ß.THREAD + ":\n  " + disagreements.join("\n  "));

    const manager = readFileSync(path.join(ß.CWD, "@boilerplate/core/module-manager.mjs"), "utf8");
    for (const literal of ['"module@" + THREAD + ".mjs"', '"module@" + role + ".mjs"', '"module@dev.mjs"', '"module@prod.mjs"']) {
        if (manager.includes(literal)) continue;
        throw new Error("module-manager.mjs no longer builds the module entry target " + literal + "; update reload-targeting.mjs appliesModuleFile");
    }
}
