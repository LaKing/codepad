// @DOC Loads async procedures from run/ directories
/* @DOC
## Run Loader
Loads async procedures from `run/` directories in modules.

### Directory Variants
- `run/` - Loaded in all threads
- `run@admin/` - Only in admin thread (thread-specific)
- `run@servers/` - In all threads with "servers" role (role-specific)

### File Convention
- `run/procedureName.mjs` → `this.run.procedureName()` on the owning module's context (there is no `ß.run.<module>` global)
- `run/proc@admin.mjs` - File-level thread filter (only loads in admin)
- Default export is the main procedure
- Named exports become overlay functions (e.g., `.validate()`)

### Procedure Pattern
Arguments and return values should be objects for named destructuring.
*/

import path from "node:path";

const β = Symbol.for("β");

function isFunction(i) {
    return Object.prototype.toString.call(i) === "[object Function]" || Object.prototype.toString.call(i) === "[object AsyncFunction]";
}

function isAsyncFunction(i) {
    return Object.prototype.toString.call(i) === "[object AsyncFunction]";
}

async function processFiles({ files, loader }) {
    const { repository, collection, module } = this;

    const run = {};

    for (const { file, name, suffix, dotted } of files) {
        // @<thread> / @dev / @prod file-level targeting.
        if (!ß.thread.fileSuffixApplies(suffix)) continue;

        // A dotted base name is refused: dots are not part of the fun/run/store naming convention, so
        // `report.daily.mjs` would truncate to `report` and could clobber a sibling (a misfiled NNNN.* file
        // belongs in hooks/).
        if (dotted) {
            this.ntc("run loader: '" + file + "' has a dotted base name — skipped (names may not contain dots) in " + module + "/" + loader);
            continue;
        }

        const { default: procedure, ...others } = await this.import("./" + loader + "/" + file);

        if (!isFunction(procedure)) this.err("The default is not a procedure definition function, for ./" + loader + "/" + file);
        else {
            const overlay = {};
            const resource = { collection, module, loader, file }; // for an open selftest observation (ß.selftest.observer)

            for (const i in others)
                if (!isFunction(others[i])) this.err(i + " is not a function definition, in ./" + loader + "/" + file);
                else {
                    if (isAsyncFunction(others[i]))
                        overlay[i] = async function runner(...args) {
                            ß.selftest?.observer?.active?.call("run", resource);
                            const context = ß.ModuleManager.getModuleContextForResource(module, loader + "/" + file);
                            return await others[i].call(context, ...args);
                        };
                    else
                        overlay[i] = function runner(...args) {
                            ß.selftest?.observer?.active?.call("run", resource);
                            const context = ß.ModuleManager.getModuleContextForResource(module, loader + "/" + file);
                            return others[i].call(context, ...args);
                        };
                    overlay[i][β] = () => ({
                        repository,
                        collection,
                        module,
                        loader,
                        file,
                    });

                    Object.defineProperty(overlay[i][β], "name", {
                        value: "getRunOverlayResource " + i + " " + [repository, collection, module, loader, file].join(" / "),
                        writable: false,
                    });
                }

            const runner = async function runner(...args) {
                ß.selftest?.observer?.active?.call("run", resource);
                try {
                    const context = ß.ModuleManager.getModuleContextForResource(module, loader + "/" + file);
                    return await procedure.call(context, ...args);
                } catch (e) {
                    đ(e);
                    throw e;
                }
            };

            Object.defineProperty(runner, "name", { value: procedure.name });

            Object.assign(runner, overlay);
            runner[β] = () => ({
                repository,
                collection,
                module,
                loader,
                file,
            });

            Object.defineProperty(runner[β], "name", { value: "getRunResource " + [repository, collection, module, loader, file].join(" / "), writable: false });

            // Warn (don't silently overwrite) on a derived-name collision:
            // two same-prefix files (e.g. report.daily.mjs + report.weekly.mjs both →
            // "report") would otherwise clobber each other with no signal. Boot-time,
            // once per collision.
            if (name in run) this.err("run loader: name collision on '" + name + "' — '" + file + "' overwrites a prior file in " + module + "/" + loader);
            run[name] = runner;
        }
    }

    return run;
}

async function runModuleDirProcessor(loader) {
    if (!this.folders.includes(loader)) return;
    const module = this.module;

    const moduledir = path.join(this.repository, this.collection, this.module, loader);

    const run = await processFiles.call(this, { files: ß.thread.loadTargetFiles(moduledir), loader });

    ß.ModuleManager.registerExports(module, "run", run);
}

export default function () {
    ß.thread.loadTargetDirectories("run").implement((target) =>
        ß.ModuleManager.registerModuleLoader(
            target,
            async function runModuledirLoader() {
                await runModuleDirProcessor.call(this, target);
            },
            { requiresDirectory: true },
        ),
    );
}
