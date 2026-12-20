// @DOC Loads synchronous utilities from fun/ directories
/* @DOC
## Fun Loader
Loads synchronous utility functions from `fun/` directories.

### Directory Variants
- `fun/` - Loaded in all threads
- `fun@admin/` - Only in admin thread (thread-specific)
- `fun@servers/` - In all threads with "servers" role (role-specific)

### File Convention
- `fun/utilName.mjs` → `this.fun.utilName()` on the owning module's context (there is no `ß.fun.<module>` global)
- `fun/util@admin.mjs` - File-level thread filter (only loads in admin), as in run/
- Default export must be a sync function
- Named exports become overlay functions

### Difference from Run
Fun functions are synchronous and simpler utilities.
Run procedures are async and follow the object args pattern.
*/

import path from "node:path";

const β = Symbol.for("β");

async function funModuledirProcessor(loader) {
    if (!this.folders.includes(loader)) return;
    const { repository, collection, module } = this;

    const moduledir = path.join(this.repository, this.collection, this.module, loader);

    const fun = {};
    for (const { file, name, suffix, dotted } of ß.thread.loadTargetFiles(moduledir)) {
        // @<thread> / @dev / @prod file-level targeting.
        if (!ß.thread.fileSuffixApplies(suffix)) continue;
        // A dotted base name is refused: dots are not part of the fun/run/store naming convention, so
        // `helper.extra.mjs` would truncate to `helper` and could clobber a sibling (a misfiled NNNN.* file
        // belongs in hooks/).
        if (dotted) {
            this.ntc("fun loader: '" + file + "' has a dotted base name — skipped (names may not contain dots) in " + module + "/" + loader);
            continue;
        }
        const { default: fn, ...others } = await this.import("./" + loader + "/" + file);
        // The fun/ contract is sync-and-pure; an async default is rejected, not registered —
        // a loud miss at the call site beats silently returning Promises from this.fun.*
        if (!ß.isFunction(fn)) {
            this.err("No default function definition ./" + loader + "/" + file);
            continue;
        }
        if (ß.isAsyncFunction(fn)) {
            this.err("Async fun function definition rejected ./" + loader + "/" + file);
            continue;
        }

        // Warn on a derived-name collision instead of silently overwriting.
        if (name in fun) this.err("fun loader: name collision on '" + name + "' — '" + file + "' overwrites a prior file in " + module + "/" + loader);
        // The file owns the loggers and bindings. Give each call fresh own
        // properties and keep the live module context as its prototype.
        let resource;
        const observed = { collection, module, loader, file }; // for an open selftest observation (ß.selftest.observer)
        const callContext = () => {
            ß.selftest?.observer?.active?.call("fun", observed);
            resource ??= ß.ModuleManager.getModuleContextForResource(module, loader + "/" + file);
            return Object.assign(Object.create(Object.getPrototypeOf(resource)), resource);
        };

        // The default export's wrapper reports and RETHROWS, as run/ and store/ do. Answering `undefined` for a
        // function that threw turned a refusing validator into one that silently passes, and every caller had
        // to remember to treat undefined as a failure.
        fun[name] = function (...args) {
            const context = callContext();
            try {
                return fn.call(context, ...args);
            } catch (e) {
                đ(e);
                throw e;
            }
        };

        Object.defineProperty(fun[name], "name", { value: fn.name });
        fun[name][β] = () => ({
            repository,
            collection,
            module,
            loader,
            file,
        });

        Object.defineProperty(fun[name][β], "name", { value: "getFunResource " + [repository, collection, module, loader, file].join(" / "), writable: false });
        const overlay = {};
        for (const i in others) {
            if (!ß.isSyncFunction(others[i])) {
                this.err(i + " is not a sync function definition, in ./" + loader + "/" + file);
                continue;
            }

            // A named export binds the context and nothing else: what it throws reaches the caller unreported,
            // as with the overlays of run/ and store/.
            overlay[i] = function (...args) {
                return others[i].call(callContext(), ...args);
            };

            overlay[i][β] = () => ({ repository, collection, module, loader, file });
            Object.defineProperty(overlay[i][β], "name", { value: "getFunResource " + [repository, collection, module, loader, file].join(" / "), writable: false });
        }
        Object.assign(fun[name], overlay);
    }

    ß.ModuleManager.registerExports(module, "fun", fun);
}

export default function () {

    ß.thread.loadTargetDirectories("fun").implement((target) =>
        ß.ModuleManager.registerModuleLoader(
            target,
            async function funModuledirLoader() {
                await funModuledirProcessor.call(this, target);
            },
            { requiresDirectory: true },
        ),
    );

}
