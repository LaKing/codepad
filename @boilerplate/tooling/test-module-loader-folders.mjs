// @DOC Exercise the real module loader in an isolated process with an empty scratch directory as argv[2].
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import manager from "../core/module-manager.mjs";

const root = path.resolve(process.argv[2]);
assert.deepEqual(readdirSync(root), []);
const moduleDir = path.join(root, "@trial-modules", "trial");
mkdirSync(path.join(moduleDir, "hooks@worker"), { recursive: true });
mkdirSync(path.join(moduleDir, "hooks"));
writeFileSync(path.join(moduleDir, "selftest"), "");
symlinkSync("hooks", path.join(moduleDir, "rpc"));
symlinkSync("selftest", path.join(moduleDir, "store"));
symlinkSync("missing", path.join(moduleDir, "aid"));
mkdirSync(path.join(root, "@trial-modules", "empty"));

const errors = [];
const thread = Object.assign(() => ({ roles: {} }), { persona: () => null, fileSuffixApplies: () => true });
globalThis.ß = { CWD: root, thread, THREAD: "worker", getLoggers: () => ({}), error: (...args) => errors.push(args) };

async function load(mm) {
    const repos = await mm.loadRepositories([root]);
    await repos.loadCollectionsBySuffix("modules");
}

const mm = manager({ THREAD: "worker" });
const calls = { trial: [], empty: [] };
const directory = { requiresDirectory: true };
function capture(name, options) {
    mm.registerModuleLoader(
        name,
        async function record(key) {
            assert.equal(this.file, key);
            assert.equal(this.module, Object.getPrototypeOf(this).module);
            assert.equal(key, "record ⇶ " + name);
            calls[this.module].push(name);
            if (name === "always") {
                await Promise.resolve();
                this.folders.push("late");
            }
        },
        options,
    );
}

capture("hooks", directory);
capture("selftest", directory); // A regular file is not a loader directory.
capture("hooks@worker", directory);
capture("always");
capture("late", directory); // An earlier loader can update the live folder list.
capture("hooks@admin", directory);
capture("store", directory);
capture("rpc", directory);
capture("aid", directory);
capture("optional", { requiresDirectory: false });
capture("other", { requiresDirectory: "yes" });
capture("replaced");
capture("last");
capture("replaced", directory); // The last registration for a key wins.
await load(mm);
assert.deepEqual(calls.trial, ["hooks", "hooks@worker", "always", "late", "rpc", "optional", "other", "last"]);
assert.deepEqual(calls.empty, ["always", "late", "optional", "other", "last"]);
assert.equal(errors.length, 1);
assert.ok(errors[0].includes("aid"));

const failing = manager({ THREAD: "worker" });
failing.registerModuleLoader(
    "rpc",
    async function reject() {
        await Promise.resolve();
        throw new Error("eligible loader failed");
    },
    directory,
);
await assert.rejects(load(failing), /eligible loader failed/);
console.log("module-loader-folders checks passed");
