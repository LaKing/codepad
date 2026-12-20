// @DOC Loads configuration from config/ directories, reads/creates files in ß.CFG
/* @DOC
## Config Loader
Loads configuration definitions from `config/` directories and resolves them against
files in `ß.CFG`, or `ß.SECRETS` for `secret: true`. Creates skeleton files with defaults when missing.

### Directory Variants
- `config/` - Loaded in all threads
- `config@admin/` - Only in admin thread (thread-specific)
- `config@servers/` - In all threads with "servers" role (role-specific)

### File Convention
- `config/myConfig.mjs` → `ß.config.moduleName.myConfig`
- Default export must be a function returning `{ file, defaults, required, secret, failure, validate, absent, hint }`
- File extension determines format: `.json` → JSON, everything else → text

### Usage Pattern
```javascript
export default function () {
    return {
        file: "myservice.json",
        defaults: { apiKey: "", endpoint: "https://example.com" },
    };
}
```
*/

import fs from "node:fs";
import path from "node:path";
import { ensurePrivatePath, isJSON, loadConfigFile, writeConfigFile } from "./include/config-file.mjs";
import { migrateFields, MODULE_URL as migrateFieldsURL } from "./include/migrate-fields.mjs";
import { migrateSecret } from "./include/migrate-secret.mjs";

// On this module's context (module.mjs exports are): a selftest's child process, which has no ß, imports the
// real loader from it (tester config-failure-policy and config-secret-first-boot).
export const MODULE_URL = import.meta.url;

function isFunction(i) {
    return Object.prototype.toString.call(i) === "[object Function]" || Object.prototype.toString.call(i) === "[object AsyncFunction]";
}

// Recursively resolve function values in a defaults object.
// Plain values pass through; functions are called once to produce the actual default.
function resolveDefaults(defaults) {
    if (isFunction(defaults)) return defaults();
    if (defaults === null || defaults === undefined) return defaults;
    if (Array.isArray(defaults)) return defaults.map(resolveDefaults);
    if (typeof defaults === "object") {
        const resolved = {};
        for (const [key, value] of Object.entries(defaults)) {
            resolved[key] = resolveDefaults(value);
        }
        return resolved;
    }
    return defaults;
}

function configFailure(context, def, stage, cause) {
    // No underlying error text: JSON parsers, validators and defaults can expose secrets. Only the definition's own hint is appended.
    const reasons = {
        CONFIG_LEGACY_LOCK: "Legacy lock: stop old migrators and inspect " + path.join(ß.CFG, ".config-migration.lock"),
        CONFIG_LOCK_START: "Cannot start the required flock helper",
        CONFIG_LOCK_BUSY: "Migration lock unavailable or busy; retry after the active migrator finishes",
        EACCES: "Access denied", EPERM: "Operation not permitted", EROFS: "Read-only filesystem",
    };
    const reason = Object.hasOwn(reasons, cause?.code) ? reasons[cause.code] : "";
    const hint = cause?.code === "CONFIG_MISSING" && typeof def.hint === "string" ? def.hint : "";
    const message = "Config " + stage + " refused for " + def.file + (reason ? ": " + reason : "") + (hint ? ": " + hint : "");
    context.err(message);
    if (def.failure === "fatal") {
        const error = new Error(message);
        Đ(error);
        throw error; // Also fail closed if a test/embedding detonator unexpectedly returns.
    }
}

function validateValue(def, value) {
    if (def.validate === undefined) return;
    if (typeof def.validate !== "function") throw new Error("Invalid config validator");
    const result = def.validate(value);
    if (result !== true) {
        // Async validators are unsupported; contain any rejection before refusing them.
        if (result && typeof result.then === "function") void Promise.resolve(result).catch(() => {});
        throw new Error("Config validation failed");
    }
}

async function configModuleDirProcessor(loader) {
    if (!this.folders.includes(loader)) return;
    const { module } = this;

    const moduledir = path.join(this.repository, this.collection, this.module, loader);

    if (!ß.config[module]) ß.config[module] = {};

    const config = {};
    const definitions = [];

    for (const { file, name, suffix, dotted } of ß.thread.loadTargetFiles(moduledir)) {
        // @<thread> / @dev / @prod file-level targeting.
        if (!ß.thread.fileSuffixApplies(suffix)) continue;
        // ß.config.<module>.<name> is the file name: as in fun/run/store, a dotted base name would truncate to its
        // first segment, and two definitions of one name would answer with whichever was read last.
        if (dotted) {
            this.ntc("config loader: '" + file + "' has a dotted base name — skipped (names may not contain dots) in " + module + "/" + loader);
            continue;
        }
        if (definitions.some((entry) => entry.name === name)) this.err("config loader: name collision on '" + name + "' — '" + file + "' overwrites a prior file in " + module + "/" + loader);

        const { default: definition } = await this.import("./" + loader + "/" + file);

        if (!isFunction(definition)) {
            this.err("Config definition must export a default function in ./" + loader + "/" + file);
            continue;
        }

        const context = ß.ModuleManager.getModuleContextForResource(module, loader + "/" + file);
        const def = definition.call(context);

        if (!def || !def.file) {
            this.err("Config definition must return { file, ... } in ./" + loader + "/" + file);
            continue;
        }

        if (def.failure !== undefined && def.failure !== "fatal" && def.failure !== "skip") {
            throw new Error("Invalid config failure policy for " + def.file);
        }
        if (![undefined, "error", "notice"].includes(def.absent) || (def.absent === "notice" && def.failure === "fatal")) {
            throw new Error("Invalid config absence policy for " + def.file); // a notice never softens a fatal identity
        }
        definitions.push({ file, name, def });
    }

    // A secret and a settings definition of the same module may share a file name: the credential lives in
    // secrets/<file>, the settings in config/<file> (devpanel-reporter's provisioned pair). That config/ file is the
    // settings definition's own, not a legacy copy of the secret, so it is never adopted into secrets/.
    const settingsFiles = new Set(definitions.filter(({ def }) => def.secret !== true).map(({ def }) => def.file));
    // Refusals are recorded per LOCATION: a refused secrets/<file> must not take a config/<file> of the same name down.
    const location = (file, secret) => path.join(secret ? ß.SECRETS : ß.CFG, file);

    // Migrate before reading ANY settings so legacy secrets never enter settings objects.
    const refused = new Set();
    for (const { def } of definitions) {
        if (!def.migrateFields && def.secret !== true) continue;
        try {
            if (def.secret === true && !settingsFiles.has(def.file)) await migrateSecret(ß.CFG, ß.SECRETS, def.file);
            if (def.migrateFields) await migrateFields(ß.CFG, def.file, def.migrateFields, def.secret === true ? ß.SECRETS : ß.CFG);
        }
        catch (error) {
            configFailure(this, def, "migration", error);
            refused.add(location(def.file, def.secret === true));
            if (def.migrateFields) refused.add(location(def.migrateFields.from, false));
        }
    }

    for (const { name, def } of definitions) {
        delete ß.config[module][name];
        if (refused.has(location(def.file, def.secret === true))) {
            if (def.failure === "fatal") configFailure(this, def, "dependent migration");
            continue;
        }
        const json = isJSON(def.file);
        const configPath = path.join(def.secret === true ? ß.SECRETS : ß.CFG, def.file);
        const required = def.required === true;
        const hasDefaults = def.defaults !== undefined;
        let value;
        let stage = "read";

        try {
            const stat = def.secret === true
                ? fs.lstatSync(configPath, { throwIfNoEntry: false })
                : fs.statSync(configPath, { throwIfNoEntry: false });
            if (stat) {
                if (!stat.isFile()) throw new Error("Expected regular config file");
                ensurePrivatePath(configPath);
                value = loadConfigFile(configPath, json);
            } else if (hasDefaults) {
                stage = "create";
                value = resolveDefaults(def.defaults);
                validateValue(def, value);
                writeConfigFile(configPath, value, json);
                value = loadConfigFile(configPath, json);
                this.notice("Created config skeleton " + def.file);
            } else if (required) {
                if (def.absent === "notice") {
                    this.notice("Config " + def.file + " not provisioned" + (typeof def.hint === "string" ? ": " + def.hint : ""));
                    continue;
                }
                throw Object.assign(new Error("Required config missing"), { code: "CONFIG_MISSING" });
            } else {
                stage = "create";
                value = json ? {} : "";
                validateValue(def, value);
                writeConfigFile(configPath, value, json);
                value = loadConfigFile(configPath, json);
                this.notice("Created config blueprint " + def.file);
            }
            stage = "validation";
            validateValue(def, value);
        } catch (error) {
            configFailure(this, def, stage, error);
            continue;
        }

        config[name] = value;
    }

    Object.assign(ß.config[module], config);
    ß.ModuleManager.setModuleContext(module, { config });
}

export default async function () {
    const spec = ß.thread.loadTargetDirectories("config");
    await spec.implement((target) =>
        ß.ModuleManager.registerModuleLoader(
            target,
            async function configModuledirLoader() {
                await configModuleDirProcessor.call(this, target);
            },
            { requiresDirectory: true },
        ),
    );

    // Post-pass: this loader registers in its own module.mjs, which runs in its
    // collection's phase 2 — AFTER every module in the SAME collection already ran its directory
    // loaders (phase 1). So a same-collection module's config/ is never reached by the per-module
    // loader above — notably rpc/config/limits.mjs, which left ß.config.rpc = {} and made the
    // "operator-tunable" rpc-limits.json silently dead. Scan the already-loaded modules once here.
    // Modules in LATER collections load after this registration and get the per-module loader, so
    // each config/ is processed exactly once (no double-scan); configModuleDirProcessor is a no-op
    // for a module with no matching config/ dir.
    for (const target of spec.targets) {
        for (const module of ß.ModuleManager.listModules()) {
            await configModuleDirProcessor.call(ß.ModuleManager.getModuleContextForResource(module, target), target);
        }
    }

    // The two migrations, for the tester's selftests of them (a loader module holds no selftest/:
    // check-loader-selftest-dirs.mjs). A child process with no ß imports migrateFieldsURL.
    return { migrateFields, migrateSecret, migrateFieldsURL };
}
