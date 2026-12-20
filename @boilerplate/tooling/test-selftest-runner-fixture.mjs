// @DOC Fixture of the test-selftest-population.mjs and test-selftest-loader-forms.mjs tests: writes a fixture application and asks the real master checks, thread registry, module manager, selftest loader and runner what each of its threads registers.
/* global ß */
import fs from "node:fs";
import path from "node:path";
import { discoverThreads, resolveDependencies } from "../core/thread-discovery.mjs";
import initThreads from "../core/init-threads.mjs";
import createModuleManager from "../core/module-manager.mjs";
import createSelftest from "../../@boilerplate-loaders/selftest/ß.selftest.mjs";
import registerSelftestLoaders from "../../@boilerplate-loaders/selftest/module.mjs";

export function writeFiles(root, map) {
    for (const [rel, content] of Object.entries(map)) {
        const full = path.join(root, rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, content);
    }
}

// What a booted thread would answer to `selftest --inventory-json`, from the real code of the boot up to the selftest
// registration (starter.mjs, thread.mjs). No port is allocated and no migration is pending. Rejects where the boot stops.
export async function runnerInventories(root, options) {
    const { THREADS, thread_definitions } = await discoverThreads({}, { cwd: root });
    resolveDependencies(thread_definitions);
    const answers = {};
    for (const thread of Object.keys(thread_definitions)) {
        const silent = () => {};
        globalThis.ß = { STARTER: "AppOne", THREAD: thread, PROD: false, CWD: root, on: silent, err: silent, error: silent, getLoggers: () => ({ err: silent }) };
        await initThreads({ THREADS, THREAD: thread, CWD: root });
        ß.ModuleManager = createModuleManager({ THREAD: thread });
        ß.selftest = createSelftest();
        const repositories = await ß.ModuleManager.loadRepositories([root]);
        registerSelftestLoaders();
        await repositories.loadCollectionsBySuffix("modules");
        answers[thread] = ß.selftest.inventory(options);
    }
    return answers;
}
