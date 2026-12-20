// @DOC Loads hook functions from hooks/ directories
/*

@DOC

Hooks can be used to collect data from several modules.

Hooks are executed in a sequence. Each step is awaited, and the result objects are merged.
The step index can be specified by the index export, which can be a const or a function that returns an integer.
If no index is specified, the hook's function is appended to the sequence.

The return values can be eventually sorted by key, that would be the method to sort by output.

*/

import path from "node:path";
import { invokeHooks } from "./include/invoke-hooks.mjs";
import { stubFor, withStub } from "./include/hook-stubs.mjs";

const β = Symbol.for("β");

function getNextFreeIndex(arr, startIndex) {
    for (let i = startIndex; i < arr.length; i++) if (arr[i] === undefined) return i;
    return arr.length;
}

async function hooksModuledirProcessor(loader) {
    if (!this.folders.includes(loader)) return;
    const { repository, collection, module } = this;

    const moduledir = path.join(this.repository, this.collection, this.module, loader);

    const hooks = {};
    // The hook name is the first segment; what follows a dot names the handler (minute.cleanup.mjs).
    for (const { file, name, suffix } of ß.thread.loadTargetFiles(moduledir)) {
        // @<thread> / @dev / @prod file-level targeting.
        if (!ß.thread.fileSuffixApplies(suffix)) continue;

        const imported = await this.import("./" + loader + "/" + file);

        const fn = imported.default;
        let index;
        if (ß.isNumber(imported.index)) index = imported.index;
        if (ß.isFunction(imported.index)) index = await imported.index.call(ß.ModuleManager.getModuleContextForResource(module, loader + "/" + file));

        if (!ß.isFunction(fn)) {
            this.err("Hook is not a function definition ./" + loader + "/" + file);
            continue;
        }

        fn.Hook = function getHookContext() {
            return { repository, collection, module, loader, file };
        };
        Object.defineProperty(fn.Hook, "name", { value: loader + " → getHookContext " + [repository, collection, module, loader, file].join(" / ") });

        fn[β] = () => ({ repository, collection, module, loader, file });
        Object.defineProperty(fn[β], "name", { value: "getHookResource " + [repository, collection, module, loader, file].join(" / "), writable: false });

        fn.moduleContext = ß.ModuleManager.getModuleContextForResource(module, loader + "/" + file);

        if (!ß.hooks[name]) {
            const hook = async function (...args) {
                const stub = stubFor(name);
                if (stub) return await stub(...args);
                return (await invokeHooks(ß.hooks[name].active, args)).results;
            };

            Object.defineProperty(hook, "name", { value: loader + ": " + name });
            hook.withReport = (...args) => invokeHooks(hook.active, args);
            // The ordinary call with each handler's elapsed time: { results, timings: [{ hook, elapsedMs, failed? }] }.
            // A context-scoped stub answers it as it answers the ordinary call (no handler runs, no timings).
            hook.timed = async function (...args) {
                const stub = stubFor(name);
                if (stub) return { results: await stub(...args), timings: [] };
                const timings = [];
                const observe = (fn, elapsedMs, failed) => {
                    const at = fn.Hook?.();
                    const timing = { hook: at ? [at.collection, at.module, at.loader, at.file].join("/") : fn.name, elapsedMs };
                    if (failed) timing.failed = true;
                    timings.push(timing);
                };
                const { results } = await invokeHooks(ß.hooks[name].active, args, observe);
                return { results, timings };
            };
            hook.withStub = (stub, body) => withStub(name, stub, body);
            hook.sequence = [];
            hook.active = [];
            hook.Hook = function getHooksContext() {
                return hook.active.map((e) => e.Hook);
            };
            Object.defineProperty(hook.Hook, "name", { value: loader + " → getHookContext " + [repository, collection, module, loader, file].join(" / ") });

            hook[β] = () => hook.sequence.filter((e) => e !== undefined).map((h) => h[β]());
            Object.defineProperty(hook[β], "name", { value: "getHookResources " + [repository, collection, module, loader, file].join(" / "), writable: false });
            hook[β].hook = true;

            ß.hooks[name] = hook;
        }

        if (ß.isNumber(index)) {
            // A taken slot stops the boot even for a file of the same name: replacing it would drop the
            // other module's handler without a word. check-hook-replacements.mjs finds literal-index cases offline.
            if (ß.is(ß.hooks[name].sequence[index])) {
                const that = ß.hooks[name].sequence[index].Hook();
                // The exit follows: the line is this process's last words (ß.LOGGING.patiently).
                ß.LOGGING.patiently(() =>
                    ß.err(
                        "ERROR - " +
                            loader +
                            ": " +
                            name +
                            " #" +
                            index +
                            " defined by " +
                            that.collection +
                            " " +
                            that.module +
                            " " +
                            that.file +
                            ", thus cannot redefine with " +
                            collection +
                            " " +
                            module +
                            " " +
                            file,
                    ),
                );
                process.exit(34);
            }
            Object.defineProperty(fn, "name", { value: name + " " + loader + "-function #" + index + " " + moduledir + "/" + file });
            ß.hooks[name].sequence[index] = fn;
        } else {
            const index = getNextFreeIndex(ß.hooks[name].sequence, 1000);
            Object.defineProperty(fn, "name", { value: name + " " + loader + "-function ~" + index + " " + moduledir + "/" + file });
            ß.hooks[name].sequence[index] = fn;
        }

        ß.hooks[name].active = ß.hooks[name].sequence.filter(ß.is);

        hooks[name] = ß.hooks[name];
        // Gate the per-hook debug dump behind ß.DEBUG: ß.epilog deep-inspects
        // the whole (growing) hook sequence and writeFiles it — unconditionally, awaited
        // inline, once per hook FILE (~200), on every thread. That is boot-path I/O + CPU
        // and litters every log dir with hook.*.log dumps nothing consumes. Debug-only now.
        if (ß.DEBUG) await ß.epilog("hook." + name, ...hooks[name].sequence);
    }

    ß.ModuleManager.setModuleContext(module, { hooks });
}

// On this module's context (module.mjs exports are): a selftest's child process, which has no ß, imports
// the real loader from it (tester@dev selftest@worker/loader-and-dump-boundaries).
export const MODULE_URL = import.meta.url;
// The same for the hook invocation (include/invoke-hooks.mjs): fox-conversation selftest@worker/assistant-registry-report.
export const invokeHooksURL = new URL("./include/invoke-hooks.mjs", import.meta.url).href;

export default function () {
    ß.thread.loadTargetDirectories("hooks").implement((target) =>
        ß.ModuleManager.registerModuleLoader(
            target,
            async function hooksModuledirLoader() {
                await hooksModuledirProcessor.call(this, target);
            },
            { requiresDirectory: true },
        ),
    );
}
