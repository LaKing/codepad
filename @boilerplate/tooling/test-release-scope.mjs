// @DOC Offline regression of the per-module release scope: whole-linked and directory collections ship as linked, any other layout refuses and names the path.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { prepare } from "./release-image.mjs";
import * as receipts from "./release-receipt.mjs";

const scratchRoot = path.resolve("runtime/temporary");
fs.mkdirSync(scratchRoot, { recursive: true });
const root = fs.mkdtempSync(path.join(scratchRoot, "release-scope-test-"));
const git = (repo, ...args) => execFileSync("git", ["-C", repo, ...args], { stdio: ["ignore", "pipe", "pipe"] });

function put(file, text) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
}

try {
    const framework = path.join(root, "framework");
    const application = path.join(root, "application");
    for (const repo of [framework, application]) {
        fs.mkdirSync(repo);
        git(repo, "init", "-q");
        git(repo, "config", "user.name", "Release fixture");
        git(repo, "config", "user.email", "release@selftest.invalid");
    }
    put(path.join(framework, "@whole-modules/whole/module.mjs"), "export default 'whole';\n");
    put(path.join(framework, "@picked-modules/alpha/module.mjs"), "export default 'alpha';\n");
    put(path.join(framework, "@picked-modules/beta/module.mjs"), "export default 'beta';\n");
    put(path.join(framework, "@picked-modules/be*/module.mjs"), "export default 'be-star';\n");
    put(path.join(framework, "@picked-modules/documentation.md"), "# picked\n");
    put(path.join(application, "App-modules/module.mjs"), "export default 'app';\n");
    put(path.join(application, "App.mjs"), "// fixture\n");
    const scope = { frameworkCollections: ["@whole-modules", "@picked-modules"], applicationCollections: ["App-modules"], applicationFiles: ["App.mjs"] };
    put(path.join(application, "deployment-scope.json"), JSON.stringify(scope));
    for (const repo of [framework, application]) {
        git(repo, "add", ".");
        git(repo, "commit", "-qm", "fixture");
    }
    // The layout is the declaration: @whole-modules linked whole, @picked-modules a directory linking alpha and "be*".
    // "be*" is a literal name: as a Git pattern it would also select the unlinked beta.
    const whole = path.join(application, "@whole-modules");
    const picked = path.join(application, "@picked-modules");
    fs.symlinkSync(path.join(framework, "@whole-modules"), whole);
    fs.mkdirSync(picked);
    fs.symlinkSync(path.join(framework, "@picked-modules/alpha"), path.join(picked, "alpha"));
    fs.symlinkSync(path.join(framework, "@picked-modules/be*"), path.join(picked, "be*"));
    const shipped = ["@picked-modules/alpha/module.mjs", "@picked-modules/be*/module.mjs", "@whole-modules/whole/module.mjs", "App-modules/module.mjs", "App.mjs", "deployment-scope.json"];
    let count = 0;
    for (const worktree of [true, false]) {
        const output = path.join(root, "candidate-" + (worktree ? "worktree" : "commits"));
        prepare({ framework, application, output, worktree });
        const receipt = receipts.verify(output);
        assert.deepEqual(Object.keys(receipt.files).sort(), shipped, "a directory collection ships only its linked entries (" + receipt.source + ")");
        assert.deepEqual(receipt.collections, ["@whole-modules", "@picked-modules", "App-modules"], "the receipt still names whole collections");
        assert.deepEqual(receipt.uncommitted, { framework: 0, application: 0 });
        receipts.verifyDeployed(output, fs.realpathSync(path.join(output, "image")));
        count++;
    }
    // Every other layout refuses, names the path and leaves no candidate behind.
    const refusals = [
        ["a plain file in a directory collection", "@picked-modules/stray.txt", () => put(path.join(picked, "stray.txt"), "x"), () => fs.rmSync(path.join(picked, "stray.txt"))],
        [
            "a link to a differently named framework entry",
            "@picked-modules/alpha",
            () => (fs.rmSync(path.join(picked, "alpha")), fs.symlinkSync(path.join(framework, "@picked-modules/beta"), path.join(picked, "alpha"))),
            () => (fs.rmSync(path.join(picked, "alpha")), fs.symlinkSync(path.join(framework, "@picked-modules/alpha"), path.join(picked, "alpha"))),
        ],
        [
            "a link outside the framework",
            "@picked-modules/gamma",
            () => (fs.mkdirSync(path.join(root, "outside/gamma"), { recursive: true }), fs.symlinkSync(path.join(root, "outside/gamma"), path.join(picked, "gamma"))),
            () => fs.rmSync(path.join(picked, "gamma")),
        ],
        ["a broken link", "@picked-modules/delta", () => fs.symlinkSync(path.join(framework, "@picked-modules/delta"), path.join(picked, "delta")), () => fs.rmSync(path.join(picked, "delta"))],
        [
            "a collection linked to another collection",
            "@whole-modules",
            () => (fs.rmSync(whole), fs.symlinkSync(path.join(framework, "@picked-modules"), whole)),
            () => (fs.rmSync(whole), fs.symlinkSync(path.join(framework, "@whole-modules"), whole)),
        ],
        ["a missing collection", "@whole-modules", () => fs.renameSync(whole, whole + ".away"), () => fs.renameSync(whole + ".away", whole)],
        [
            "an empty directory collection",
            "@picked-modules",
            () => (fs.renameSync(picked, picked + ".away"), fs.mkdirSync(picked)),
            () => (fs.rmdirSync(picked), fs.renameSync(picked + ".away", picked)),
        ],
    ];
    for (const [label, named, apply, undo] of refusals) {
        apply();
        const output = path.join(root, "refused");
        const pattern = new RegExp("Release scope refused: " + named.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + " ");
        assert.throws(() => prepare({ framework, application, output, worktree: true }), pattern, label);
        assert.ok(!fs.existsSync(output), label + " leaves no candidate");
        undo();
        count++;
    }
    prepare({ framework, application, output: path.join(root, "restored"), worktree: true });
    console.log(count + " release scope tests passed");
} finally {
    fs.rmSync(root, { recursive: true, force: true });
}
