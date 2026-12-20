// @DOC Deterministic, versioned inventory of registered selftests per application and thread (boot-free static discovery and live-runner normalization).
import fs from "node:fs";
import path from "node:path";
import { findCollisions, inventory as moduleInventory } from "./check-module-names.mjs";
import { appliesFile, loaderFileSuffix, moduleLoaded, threadFacets } from "./reload-targeting.mjs";
import { codePointCompare, serializeReceipt } from "./release-receipt.mjs";
import { selection } from "../../@boilerplate-loaders/selftest/include/select.mjs";
import { readSerialModule, scanTestExports } from "./selftest-declarations.mjs";
import { applicationId, brokenModuleLinks, discoverThreadRegistry, isDirectory, registryFailures, resolveOnceRepresentative } from "./selftest-discovery.mjs";

export { applicationId, discoverThreadRegistry };
export const INVENTORY_SCHEMA = "selftest-inventory/v1";

const SELFTEST_DIR = /^selftest(?:@(.+))?$/;
// A migration module (core/module-manager.mjs, DeferredModules) is loaded on the worker only, and only while its
// completion record is missing: the source tree cannot tell whether its tests register.
const MIGRATION_COLLECTION = /migration-modules$/;
const MIGRATION_THREAD = "worker";
export const PENDING_MIGRATION = "deferred:pending-migration";

const suffixOf = (dirName) => SELFTEST_DIR.exec(dirName)?.[1] ?? "";

// One inventory entry. Static discovery and the live runner both pass here, so the source, role and variants of a
// registration are derived once, from its `<loader>/<file>` and the thread's roles.
function entryOf({ application, thread, roles, collection, t, serialModule, deferred = false, parseError = null, sel }) {
    const at = t.file.indexOf("/");
    const loader = t.file.slice(0, at);
    const dirSuffix = suffixOf(loader);
    const fileSuffix = loaderFileSuffix("selftest", t.file.slice(at + 1));
    const role = roles.includes(dirSuffix) ? dirSuffix : null;
    const variants = [];
    if (dirSuffix) variants.push(role ? "role:" + role : "dir:" + dirSuffix);
    if (fileSuffix) variants.push("file:" + fileSuffix);
    if (t.once) variants.push("once:" + t.once);
    if (deferred) variants.push(PENDING_MIGRATION);
    return {
        key: t.module + "/" + t.name,
        application,
        thread,
        module: t.module,
        collection,
        name: t.name,
        source: sourceOf(collection, t.module, t.file),
        loader,
        role,
        variants,
        once: t.once,
        heavy: t.heavy,
        benchmark: t.benchmark,
        destructive: t.destructive,
        external: t.external,
        isolated: t.isolated,
        serial: t.serial,
        serialModule,
        treeWide: t.treeWide,
        ownDriveOnly: t.ownDriveOnly,
        system: t.system,
        selected: sel.selected,
        skipped: sel.skipped,
        skipReason: sel.skipReason,
        ...(parseError ? { parseError } : {}),
    };
}

const sourceOf = (collection, module, file) => (collection ? collection + "/" : "") + module + "/" + file;

function inventoryOf({ application, dev, incomplete, duplicateKeys, threads }) {
    return {
        schema: INVENTORY_SCHEMA,
        application,
        dev,
        complete: incomplete.length === 0 && duplicateKeys.length === 0,
        incomplete: [...new Set(incomplete)].sort(codePointCompare),
        duplicateKeys: duplicateKeys.sort((a, b) => codePointCompare(a.thread + "\0" + a.key, b.thread + "\0" + b.key)),
        threads,
    };
}

const threadOf = (definition, roles, tests) => ({
    lifecycle: definition.lifecycle ?? "service",
    roles: [...roles].sort(codePointCompare),
    testCount: Object.keys(tests).length,
    tests,
});

function scanModuleSelftestDirs(modules, parser, readdir, incomplete) {
    const moduleEntries = [];
    for (const m of modules.sort((a, b) => codePointCompare(a.collection + "/" + a.module, b.collection + "/" + b.module))) {
        const moduleDir = path.join(m.root, m.collection, m.module);
        let children;
        try {
            children = readdir(moduleDir, { withFileTypes: true });
        } catch (err) {
            incomplete.push("unreadable module dir " + m.collection + "/" + m.module + ": " + err.message);
            continue;
        }
        // A -general or -loaders collection loads before the selftest loader, which never sees its directories.
        if (!m.collection.endsWith("-modules")) continue;
        const stDirs = children
            .filter((c) => SELFTEST_DIR.test(c.name) && (c.isDirectory() || (c.isSymbolicLink() && isDirectory(path.join(moduleDir, c.name)))))
            .map((c) => c.name)
            .sort(codePointCompare);
        if (stDirs.length === 0) continue;
        const serialMod = readSerialModule(moduleDir);
        const dirs = [];
        for (const dirName of stDirs) {
            const dirPath = path.join(moduleDir, dirName);
            let files;
            try {
                // A file that is itself a link is not a registration: the runner's listTests takes plain files only.
                files = readdir(dirPath, { withFileTypes: true })
                    .filter((f) => f.isFile() && f.name.endsWith(".mjs"))
                    .map((f) => f.name)
                    .sort(codePointCompare);
            } catch (err) {
                incomplete.push("unreadable selftest dir " + m.collection + "/" + m.module + "/" + dirName + ": " + err.message);
                continue;
            }
            dirs.push({
                dirName,
                dirSuffix: suffixOf(dirName),
                files: files.map((fileName) => {
                    let meta;
                    return {
                        fileName,
                        fileSuffix: loaderFileSuffix("selftest", fileName),
                        name: fileName.slice(0, -4).split("@")[0],
                        // Read once, and only for a thread that loads the file.
                        read: () => (meta ??= scanTestExports(parser, path.join(dirPath, fileName))),
                    };
                }),
            });
        }
        moduleEntries.push({ m, serialMod, dirs });
    }
    return moduleEntries;
}

// Builds a deterministic, boot-free selftest inventory across all threads declared in `registry`.
export function buildStaticInventory({ root, application = applicationId(root), registry, parser, options = {}, readdir = fs.readdirSync }) {
    const dev = registry.dev === true;
    const { entries, failures } = moduleInventory([root], readdir);
    const modules = entries.map((m) => ({ ...m, deferred: MIGRATION_COLLECTION.test(m.collection) && fs.existsSync(path.join(m.root, m.collection, m.module, "migration.json")) }));
    // The module manager's gates: the thread of the collection ("" in x@-modules, which no thread loads), the run mode of
    // the module and the migrations. A module that no thread loads is not read and cannot make the inventory incomplete.
    const loads = (m, thread) => (m.thread === null || m.thread === thread) && moduleLoaded(m.module, null, thread, dev) && (!m.deferred || thread === MIGRATION_THREAD);
    const threadNames = Object.keys(registry.threads ?? {}).sort(codePointCompare);
    const threads = {};
    const duplicateKeys = [];
    const incomplete = [...failures, ...brokenModuleLinks({ root, dev, readdir }), ...registryFailures(registry)];
    const loaded = modules.filter((m) => threadNames.some((thread) => loads(m, thread)));
    const moduleEntries = scanModuleSelftestDirs(loaded, parser, readdir, incomplete);
    if (threadNames.length === 0) incomplete.push("no thread is declared: the test population is unknown");

    for (const thread of threadNames) {
        for (const { module, group } of findCollisions(loaded.filter((m) => loads(m, thread))))
            incomplete.push('module name "' + module + '" is taken by ' + group.map((m) => m.collection).join(", ") + ": the boot stops on it");
        const def = registry.threads[thread] ?? {};
        const { roles } = threadFacets(def);
        // The suffixes the loader targets, in its order (core/init-threads.mjs, loadTargetDirectories): a thread or a role may
        // have the name of a mode, each role is followed by its own properties, and a duplicate key keeps the later file.
        const targets = ["", thread, dev ? "dev" : "prod", ...roles.flatMap((role) => [role, ...threadFacets({ roles: { [role]: def.roles[role] } }).properties])];
        const testsMap = new Map();
        const serialModules = new Map();
        const extraMeta = new Map();

        for (const { m, serialMod, dirs } of moduleEntries) {
            if (!loads(m, thread)) continue;
            if (serialMod) serialModules.set(m.module, serialMod);
            const applied = dirs.filter((d) => targets.includes(d.dirSuffix)).sort((a, b) => targets.indexOf(a.dirSuffix) - targets.indexOf(b.dirSuffix));
            // The master assigns the ports at boot (core/instance.mjs), so the declared number does not decide.
            const ported = roles.includes("servers") ? dirs.filter((d) => d.dirSuffix.startsWith("servers.port:")) : [];
            for (const d of ported) incomplete.push(thread + ": " + sourceOf(m.collection, m.module, d.dirName) + " targets a port that only a running thread knows");
            for (const d of applied) {
                for (const { fileName, fileSuffix, name, read } of d.files) {
                    if (!appliesFile(fileSuffix, thread, dev)) continue;
                    const meta = read();
                    const key = m.module + "/" + name;
                    const file = d.dirName + "/" + fileName;
                    const source = sourceOf(m.collection, m.module, file);
                    if (meta.refused) {
                        incomplete.push(thread + ": " + source + " " + meta.refused);
                        continue;
                    }
                    if (meta.parseError) incomplete.push(thread + ": " + source + " cannot be parsed, so its declarations are unknown: " + meta.parseError);
                    for (const what of meta.unresolved) incomplete.push(thread + ": " + source + " " + what);
                    if (testsMap.has(key)) {
                        const previous = extraMeta.get(key);
                        duplicateKeys.push({ thread, key, existing: sourceOf(previous.collection, m.module, testsMap.get(key).file), overwriting: source });
                    }
                    const { refused: _refused, unresolved: _unresolved, parseError, ...flags } = meta;
                    const isolated = flags.isolated && d.dirName !== "selftest" && !flags.serial && !flags.destructive ? flags.isolated : false;
                    const once = resolveOnceRepresentative(flags.once, d.dirName, def, registry);
                    testsMap.set(key, { ...flags, module: m.module, name, file, isolated, once });
                    extraMeta.set(key, { collection: m.collection, deferred: m.deferred, parseError });
                }
            }
        }

        const { results, items } = selection(testsMap, serialModules, options, thread);
        const byKey = new Map();
        for (const r of results) if (r) byKey.set(r.test, { selected: false, skipped: true, skipReason: r.reason });
        for (const { t } of items) byKey.set(t.key, { selected: true, skipped: false, skipReason: null });

        const tests = {};
        for (const key of [...testsMap.keys()].sort(codePointCompare)) {
            const t = testsMap.get(key);
            const sel = byKey.get(key) ?? { selected: false, skipped: false, skipReason: null };
            tests[key] = entryOf({ application, thread, roles, t, serialModule: serialModules.get(t.module) ?? false, sel, ...extraMeta.get(key) });
        }
        threads[thread] = threadOf(def, roles, tests);
    }
    return inventoryOf({ application, dev, incomplete, duplicateKeys, threads });
}

// Normalizes live runner inventory outputs (`ß.selftest.inventory()` per thread) into `selftest-inventory/v1`.
export function normalizeRunnerInventory({ application, liveThreads, dev = true }) {
    const threads = {};
    const duplicateKeys = [];
    const incomplete = [];
    for (const thread of Object.keys(liveThreads).sort(codePointCompare)) {
        const raw = liveThreads[thread];
        if (!raw || !Array.isArray(raw.tests)) {
            incomplete.push(thread + ": missing or invalid runner inventory");
            continue;
        }
        for (const field of ["lifecycle", "roles", "pending", "duplicateKeys"])
            if (raw[field] === undefined) incomplete.push(thread + ": the runner inventory does not state " + field);
        if (raw.pending > 0) incomplete.push(thread + ": " + raw.pending + " selftest file(s) not yet imported");
        const roles = raw.roles ?? [];
        const byKey = new Map(raw.tests.map((t) => [t.key, t]));
        for (const { key, existing, overwriting } of raw.duplicateKeys ?? []) {
            const { collection = null, module = key.split("/")[0] } = byKey.get(key) ?? {};
            duplicateKeys.push({ thread, key, existing: sourceOf(collection, module, existing), overwriting: sourceOf(collection, module, overwriting) });
        }
        const tests = {};
        for (const key of [...byKey.keys()].sort(codePointCompare)) {
            const t = byKey.get(key);
            tests[key] = entryOf({ application, thread, roles, collection: t.collection ?? null, t, serialModule: t.serialModule, sel: t });
        }
        threads[thread] = threadOf(raw, roles, tests);
    }
    return inventoryOf({ application, dev, incomplete, duplicateKeys, threads });
}

export const serializeInventory = (inv) => serializeReceipt(inv);
