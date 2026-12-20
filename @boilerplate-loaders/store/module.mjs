// @DOC Loads state management from store/ directories
/* @DOC
## Store Loader
Loads state management functions from `store/` directories.

### Directory Variants
- `store/` - Loaded in all threads
- `store@admin/` - Only in admin thread (thread-specific)
- `store@servers/` - In all threads with "servers" role (role-specific)

### File Convention
- `store/stateName.mjs` → `this.store.stateName` on the owning module's context (there is no `ß.store.<module>` global)
- Default export is optional (unlike run)
- Named exports become the primary interface
- Arguments and return values can be any type (unlike run's object pattern)

### Usage Pattern
```javascript
export async function get(key) { return cache.get(key); }
export async function set(key, value) { cache.set(key, value); }
```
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

    const store = {};

    for (const { file, name, suffix, dotted } of files) {
        // @<thread> / @dev / @prod file-level targeting.
        if (!ß.thread.fileSuffixApplies(suffix)) continue;

        // A dotted base name is refused: dots are not part of the fun/run/store naming convention, so
        // `cache.warm.mjs` would truncate to `cache` and could clobber a sibling (a misfiled NNNN.* file
        // belongs in hooks/).
        if (dotted) {
            this.ntc("store loader: '" + file + "' has a dotted base name — skipped (names may not contain dots) in " + module + "/" + loader);
            continue;
        }

        const { default: procedure = () => {}, ...others } = await this.import("./" + loader + "/" + file);

        const overlay = {};
        const resource = { collection, module, loader, file }; // for an open selftest observation (ß.selftest.observer)

        for (const i in others)
            if (!isFunction(others[i])) this.err(i + " is not a function definition, in ./" + loader + "/" + file);
            else {
                if (isAsyncFunction(others[i]))
                    overlay[i] = async function storing(...args) {
                        ß.selftest?.observer?.active?.call("store", resource);
                        const context = ß.ModuleManager.getModuleContextForResource(module, loader + "/" + file);
                        return await others[i].call(context, ...args);
                    };
                else
                    overlay[i] = function storing(...args) {
                        ß.selftest?.observer?.active?.call("store", resource);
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
                    value: "getStoreOverlayResource " + i + " " + [repository, collection, module, loader, file].join(" / "),
                    writable: false,
                });
            }

        const storing = async function storing(...args) {
            ß.selftest?.observer?.active?.call("store", resource);
            try {
                const context = ß.ModuleManager.getModuleContextForResource(module, loader + "/" + file);
                return await procedure.call(context, ...args);
            } catch (e) {
                đ(e);
                throw e;
            }
        };

        Object.defineProperty(storing, "name", { value: procedure.name });

        Object.assign(storing, overlay);

        storing[β] = () => ({
            repository,
            collection,
            module,
            loader,
            file,
        });

        Object.defineProperty(storing[β], "name", {
            value: "getStoreOverlayResource " + [repository, collection, module, loader, file].join(" / "),
            writable: false,
        });

        // Warn on a derived-name collision instead of silently overwriting.
        if (name in store) this.err("store loader: name collision on '" + name + "' — '" + file + "' overwrites a prior file in " + module + "/" + loader);
        store[name] = storing;
    }

    return store;
}

async function storeModuleDirProcessor(loader) {
    if (!this.folders.includes(loader)) return;
    const module = this.module;

    const moduledir = path.join(this.repository, this.collection, this.module, loader);

    const store = await processFiles.call(this, { files: ß.thread.loadTargetFiles(moduledir), loader });

    ß.ModuleManager.registerExports(module, "store", store);
}

export default function () {
    ß.thread.loadTargetDirectories("store").implement((target) =>
        ß.ModuleManager.registerModuleLoader(
            target,
            async function storeModuledirLoader() {
                await storeModuleDirProcessor.call(this, target);
            },
            { requiresDirectory: true },
        ),
    );
}
