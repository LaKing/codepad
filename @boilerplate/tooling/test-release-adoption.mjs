// @DOC Offline regression of a quick deploy adopting a carried frontend manifest the deployed receipt does not list: the verdict, quick-deploy.sh's real adoption and code-sync blocks on a fixture host, every refusal, and deps-check afterwards.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import * as receipts from "./release-receipt.mjs";
import { quickAdopt, quickVerdict } from "./release-quick.mjs";
import { LOCK, MANIFEST, block, fixture, owned, put, read, release, runBlocks, tooling, withScratch, withoutFrontend } from "./release-test-fixtures.mjs";

const CARRIED = [MANIFEST, LOCK];
// cp -p keeps inode and mtime but not ctime, so ctime is the proof that a file was not written; a chmod moves it too,
// so it is compared only for a file whose mode needed no alignment.
const identity = (file, withCtime = true) => {
    const stat = fs.statSync(file);
    return { ino: stat.ino, mtimeMs: stat.mtimeMs, ctimeMs: withCtime ? stat.ctimeMs : null, text: fs.readFileSync(file, "utf8") };
};
const identities = (project) => [identity(path.join(project, MANIFEST)), identity(path.join(project, LOCK), false)];

// A host deployed by an older release: the candidate's tree with the frontend manifest the tooling did not carry yet
// placed beside it, and a receipt that does not list it.
function setup(root) {
    const repos = fixture(root, { files: owned });
    const carried = release(repos, root, true);
    const project = path.join(root, "project");
    fs.cpSync(path.join(carried.candidate, "image"), project, { recursive: true });
    const legacyFile = path.join(project, "runtime/releases/current-receipt.json");
    put(legacyFile, receipts.serializeReceipt(withoutFrontend(carried.receipt)));
    return { repos, carried, project, legacyFile, backup: path.join(root, "quick-backup") };
}
const adoptAndSync = ({ carried, project, backup }, candidate = carried.candidate) =>
    runBlocks(project, { candidate, project_dir: project, backup }, block("quick-deploy.sh", "quick adoption"), block("quick-deploy.sh", "code sync"));
function refusal(context, candidate) {
    try {
        adoptAndSync(context, candidate);
    } catch (error) {
        return error.stderr;
    }
    assert.fail("the quick deploy went out");
}

// AC1, AC4, AC5: adopted, never written, recorded with the host's hashes; deps-check then matches.
function testAdopts() {
    withScratch((root) => {
        const context = setup(root);
        const { carried, project, legacyFile } = context;
        assert.deepEqual(quickVerdict(carried.receipt, withoutFrontend(carried.receipt)), { adopt: CARRIED, blockers: [] }, "neither a root-set nor a manifest change");
        const cli = spawnSync(process.execPath, [path.join(tooling, "release-image.mjs"), "quick-blockers", carried.candidate, legacyFile], { encoding: "utf8" });
        assert.equal(cli.status, 0, cli.stderr);
        assert.equal(cli.stdout, "", "quick-blockers has nothing to say");
        fs.chmodSync(path.join(project, LOCK), 0o664);
        const before = identities(project);
        const output = adoptAndSync(context);
        for (const name of CARRIED) assert.match(output, new RegExp("^adopted \\(identical on the host, not written\\): " + name + "$", "m"));
        assert.deepEqual(identities(project), before, "the adopted files are not written: same inode, mtime, ctime and bytes");
        assert.equal(fs.statSync(path.join(project, LOCK)).mode & 0o777, 0o644, "only a differing mode is aligned");
        assert.equal(read(path.join(context.backup, MANIFEST)), null, "nothing adopted goes to the quick backup");
        receipts.verifyDeployed(carried.candidate, project);
        for (const name of CARRIED) assert.equal(carried.receipt.files[name].sha256, receipts.sha256File(path.join(project, name)), "the new receipt lists the host's hash");
        put(legacyFile, fs.readFileSync(path.join(carried.candidate, "receipt.json"), "utf8"));
        const depsCheck = spawnSync(process.execPath, [path.join(tooling, "stage-deps-receipt.mjs"), project, "ok"], { encoding: "utf8" });
        assert.equal(depsCheck.status, 0, depsCheck.stdout + depsCheck.stderr);
        assert.match(depsCheck.stdout, /^dependencies: match$/m);
    });
}

// AC2 (a)-(d) and AC3: each refuses as before, naming why, and leaves the host untouched.
function testRefuses() {
    withScratch((root) => {
        const context = setup(root);
        const { repos, carried, project } = context;
        put(path.join(project, LOCK), "drifted\n");
        assert.match(refusal(context), /frontend\/package-lock\.json is carried for the first time and differs on the host/, "(a) host file differs");
        assert.equal(read(path.join(project, LOCK)), "drifted\n");
        fs.rmSync(path.join(project, LOCK));
        assert.match(refusal(context), /frontend\/package-lock\.json is carried for the first time and is absent on the host/, "(b) host file absent");
        assert.equal(read(path.join(project, LOCK)), null);
        fs.writeFileSync(path.join(project, LOCK), owned[LOCK]);
        // (c) and AC3: another root file and a new module manifest are never adopted, even when the host holds them.
        put(
            path.join(repos.application, "deployment-scope.json"),
            JSON.stringify({ frameworkCollections: ["@example-modules"], applicationCollections: ["App-modules"], applicationFiles: ["App.mjs", "Extra.mjs"] }),
        );
        put(path.join(repos.application, "Extra.mjs"), "// extra\n");
        put(path.join(project, "Extra.mjs"), "// extra\n");
        put(path.join(repos.application, "App-modules/m/package.json"), "{}\n");
        put(path.join(project, "App-modules/m/package.json"), "{}\n");
        const wider = release(repos, root, true);
        assert.deepEqual(quickVerdict(wider.receipt, withoutFrontend(carried.receipt)), {
            adopt: CARRIED,
            blockers: ["rootFiles differ", "changed: App-modules/m/package.json", "changed: deployment-scope.json"],
        });
        assert.match(
            refusal(context, wider.candidate),
            /needs the full release:\n {2}rootFiles differ\n {2}changed: App-modules\/m\/package\.json/,
            "(c) another root-set difference",
        );
        // (d) a manifest the previous receipt lists has changed: nothing is adopted.
        const relocked = { ...carried.receipt, files: { ...carried.receipt.files, [LOCK]: { sha256: "0", mode: 0o644 } } };
        assert.deepEqual(quickVerdict(relocked, carried.receipt), { adopt: [], blockers: ["changed: " + LOCK] }, "(d) a listed manifest changed");
        put(context.legacyFile, receipts.serializeReceipt(carried.receipt));
        put(path.join(project, LOCK), "edited\n");
        assert.throws(() => quickAdopt(wider.candidate, context.legacyFile, project), /changed: App-modules\/m\/package\.json/);
        assert.throws(() => quickAdopt(carried.candidate, path.join(root, "absent.json"), project), /no deployed receipt to compare with/);
    });
}

// A full release between the authoring-side check and the host lock: the host's receipt lists the files, nothing is adopted.
function testHostReceiptDecides() {
    withScratch((root) => {
        const { carried, project, legacyFile } = setup(root);
        put(legacyFile, receipts.serializeReceipt(carried.receipt));
        assert.deepEqual(quickAdopt(carried.candidate, legacyFile, project), []);
    });
}

// AC5: the adoption block runs in the host part, under the host lock, after the root checks and before every guard
// that leads to a write.
function testPosition() {
    const text = fs.readFileSync(path.join(tooling, "quick-deploy.sh"), "utf8");
    const remote = text.indexOf("<<'REMOTE'");
    const at = (marker) => text.indexOf(marker, remote);
    const adoption = at("# BEGIN quick adoption");
    assert.ok(remote > 0 && at("flock -n 9 ||") > remote && at("flock -n 9 ||") < adoption && at('bp_root_check "$name"') < adoption);
    assert.ok(adoption < at("preflight=$(") && adoption < at('mkdir -p "$backup"') && adoption < at("# BEGIN code sync"));
}

testAdopts();
testRefuses();
testHostReceiptDecides();
testPosition();
console.log("release quick adoption regression: ok");
