// @DOC Offline regression of the application-owned frontend manifest a release carries: image and receipt with and without it, the deploy scripts' real copy, backup and restore blocks, quick blockers and deps-check.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import * as receipts from "./release-receipt.mjs";
import {
    BASE_ROOTS,
    LOCK,
    MANIFEST,
    block,
    fixture,
    fixtureShell,
    frontendKeys,
    nextSerial,
    owned,
    put,
    read,
    release,
    runBlocks,
    scratchRoot,
    tooling,
    withScratch,
    withoutFrontend,
} from "./release-test-fixtures.mjs";

const REVIEWS = "frontend/install-scripts.json";
const git = (repo, ...args) => execFileSync("git", ["-C", repo, ...args], { stdio: ["ignore", "pipe", "pipe"] });

function testWithoutFrontend() {
    withScratch((root) => {
        const repos = fixture(root);
        for (const worktree of [true, false]) {
            const { receipt } = release(repos, root, worktree);
            assert.deepEqual(receipt.rootFiles, BASE_ROOTS, "no frontend: the receipt roots are the scope's");
            assert.deepEqual(Object.keys(receipt.files).sort(), ["@example-modules/module.mjs", "App-modules/module.mjs", "App.mjs", "deployment-scope.json"]);
        }
        // A lone lock selects nothing in dependencies.mjs, so nothing is carried; neither is an ignored frontend/.
        put(path.join(repos.application, LOCK), "{}\n");
        assert.deepEqual(frontendKeys(release(repos, root, true).receipt), [], "a lone lock is not carried");
        put(path.join(repos.application, ".gitignore"), "frontend/\n");
        put(path.join(repos.application, MANIFEST), "{}\n");
        assert.deepEqual(release(repos, root, true).receipt.rootFiles, BASE_ROOTS, "an ignored frontend/ is not carried");
    });
}

function testWithFrontend() {
    withScratch((root) => {
        const repos = fixture(root, { files: owned });
        const expected = ["App.mjs", MANIFEST, LOCK, "deployment-scope.json"];
        for (const worktree of [true, false]) {
            const { candidate, receipt } = release(repos, root, worktree);
            assert.deepEqual(receipt.rootFiles, expected, "the manifest and its lock are receipt roots");
            assert.deepEqual(frontendKeys(receipt), [LOCK, MANIFEST]);
            assert.equal(fs.readFileSync(path.join(candidate, "image", LOCK), "utf8"), owned[LOCK]);
            assert.deepEqual(receipt.uncommitted, { framework: 0, application: 0 });
        }
        put(path.join(repos.application, LOCK), '{"lockfileVersion":3,"edited":true}\n');
        assert.equal(release(repos, root, true).receipt.uncommitted.application, 1, "a worktree release ships the edited lock");
        assert.throws(() => release(repos, root, false), /Uncommitted files in release scope/, "a commit release refuses an edited lock");
        git(repos.application, "checkout", "--", LOCK);
        fs.rmSync(path.join(repos.application, LOCK));
        assert.throws(() => release(repos, root, false), /Uncommitted files in release scope/, "a commit release refuses a deleted lock");
    });
    withScratch((root) => {
        // Newly added and not committed: the commit release refuses instead of releasing the revision without it.
        const repos = fixture(root);
        for (const [name, text] of Object.entries(owned)) put(path.join(repos.application, name), text);
        assert.throws(() => release(repos, root, false), /Uncommitted files in release scope/);
        assert.deepEqual(release(repos, root, true).receipt.uncommitted.application, 2);
    });
    withScratch((root) => {
        // The host installs a lock with install scripts only by their reviews, so the reviews travel with it.
        const repos = fixture(root, { files: { ...owned, [REVIEWS]: "{}\n" } });
        for (const worktree of [true, false]) {
            const { candidate, receipt } = release(repos, root, worktree);
            assert.deepEqual(receipt.rootFiles, ["App.mjs", MANIFEST, LOCK, REVIEWS, "deployment-scope.json"], "the reviews are receipt roots");
            assert.equal(fs.readFileSync(path.join(candidate, "image", REVIEWS), "utf8"), "{}\n");
        }
    });
    withScratch((root) => {
        // A scope that names frontend/ ships it as a collection; nothing is carried twice.
        const repos = fixture(root, { scope: { applicationCollections: ["App-modules", "frontend"] }, files: owned });
        const { receipt } = release(repos, root, true);
        assert.deepEqual(receipt.rootFiles, BASE_ROOTS);
        assert.deepEqual(receipt.collections, ["@example-modules", "App-modules", "frontend"]);
        assert.deepEqual(frontendKeys(receipt), [LOCK, MANIFEST]);
    });
}

function testFixtureShell() {
    withScratch((root) => {
        const startup = path.join(root, "startup");
        const { candidate } = release(fixture(root), root, true);
        const project = path.join(root, "project");
        fs.mkdirSync(project);
        put(startup, "cd ..\n");
        assert.equal(runBlocks(project, { candidate, BASH_ENV: startup }, "pwd -P").trim(), fs.realpathSync(project));
    });
}

function testDeployBlocks() {
    withScratch((root) => {
        const repos = fixture(root, { files: owned });
        const { candidate } = release(repos, root, true);
        for (const before of ["old", null]) {
            // A host that holds an older application frontend (an earlier tool put it there), and one that holds none.
            const project = path.join(root, "project-" + nextSerial());
            fs.mkdirSync(path.join(project, "runtime/releases"), { recursive: true });
            if (before) put(path.join(project, MANIFEST), before);
            const backup = path.join(project, "runtime/releases/backup-test");
            fs.mkdirSync(path.join(backup, "code"), { recursive: true });
            const full = { candidate, backup, backup_tool: path.join(tooling, "release-backup.sh"), previous_backup: "" };
            runBlocks(project, full, block("deploy-release.sh", "code backup"), block("deploy-release.sh", "code placement"));
            assert.equal(read(path.join(backup, "code", MANIFEST)), before, "the cold backup keeps the carried file under its own path");
            if (!before) assert.match(read(path.join(backup, "absent-roots.txt")), /^frontend\/package\.json$/m, "a previously absent carried file is recorded absent");
            receipts.verifyDeployed(candidate, project);
            const retained = path.join(project, "runtime/releases/rolled-back-test");
            runBlocks(project, { candidate, backup, retained }, block("rollback-release.sh", "code restore"));
            assert.equal(read(path.join(project, MANIFEST)), before, "rollback restores the predecessor, its absence included");
            assert.equal(read(path.join(retained, "code", LOCK)), owned[LOCK], "the failed release's file is retained");
        }
    });
}

function testQuickBlock() {
    withScratch((root) => {
        const repos = fixture(root, { files: owned });
        const first = release(repos, root, true);
        const project = path.join(root, "project");
        fs.cpSync(path.join(first.candidate, "image"), project, { recursive: true });
        put(path.join(repos.application, "App.mjs"), "// code only\n");
        const second = release(repos, root, true);
        assert.deepEqual(receipts.quickDeployBlockers(second.receipt, first.receipt), [], "a carried, unchanged manifest lets a code change go out quick");
        put(path.join(project, LOCK), "drifted\n");
        const backup = path.join(root, "quick-backup");
        runBlocks(project, { candidate: second.candidate, backup }, block("quick-deploy.sh", "code sync"));
        receipts.verifyDeployed(second.candidate, project);
        assert.equal(read(path.join(backup, LOCK)), "drifted\n", "a replaced carried file is kept in the quick backup");
        // The raw rule still sees the first carrying release as a root-set change; quick-deploy.sh adopts it instead
        // (release-quick.mjs, covered by test-release-adoption.mjs).
        assert.deepEqual(receipts.quickDeployBlockers(first.receipt, withoutFrontend(first.receipt)), ["rootFiles differ", "changed: " + LOCK, "changed: " + MANIFEST]);
        const relocked = { ...second.receipt, files: { ...second.receipt.files, [LOCK]: { sha256: "0", mode: 0o644 } } };
        assert.deepEqual(receipts.quickDeployBlockers(relocked, second.receipt), ["changed: " + LOCK], "an edited frontend lock needs the full release");
        put(path.join(project, LOCK), "edited\n");
        assert.throws(() => receipts.verifyDeployed(second.candidate, project), /Deployed content mismatch: frontend\/package-lock\.json/);
        fs.rmSync(path.join(project, "frontend"), { recursive: true });
        fs.mkdirSync(path.join(root, "elsewhere"));
        for (const name of ["package.json", "package-lock.json"]) fs.copyFileSync(path.join(second.candidate, "image/frontend", name), path.join(root, "elsewhere", name));
        fs.symlinkSync(path.join(root, "elsewhere"), path.join(project, "frontend"));
        assert.throws(() => receipts.verifyDeployed(second.candidate, project), /Symlink in deployed code path/);
        const check = spawnSync("bash", [...fixtureShell, 'source "$1/release-roots.sh"; bp_root_check frontend/package.json', "check", tooling], { cwd: project, encoding: "utf8" });
        assert.equal(check.status, 1, "a nested root under a symlinked parent is refused before anything is written");
    });
}

function testRootCheck() {
    const verdict = (name) => spawnSync("bash", [...fixtureShell, 'source "$1/release-roots.sh"; bp_root_check "$2" 2> /dev/null', "check", tooling, name], { cwd: scratchRoot }).status;
    for (const name of ["App.mjs", "@boilerplate", MANIFEST]) assert.equal(verdict(name), 0, name);
    for (const name of ["../x", "/x", "a/./b", "a//b", "a/..", "", "a b"]) assert.equal(verdict(name), 1, JSON.stringify(name));
}

// deps-check on a base released with the carried manifest: match; an edited lock is still a named deviation.
function testDepsCheck() {
    withScratch((root) => {
        const repos = fixture(root, { files: owned });
        const { candidate, receipt } = release(repos, root, true);
        const base = path.join(root, "base");
        fs.cpSync(path.join(candidate, "image"), base, { recursive: true });
        const receiptFile = path.join(base, "runtime/releases/current-receipt.json");
        put(receiptFile, receipts.serializeReceipt(receipt));
        const depsCheck = () => spawnSync(process.execPath, [path.join(tooling, "stage-deps-receipt.mjs"), base, "ok"], { encoding: "utf8" });
        let result = depsCheck();
        assert.equal(result.status, 0, result.stdout + result.stderr);
        assert.match(result.stdout, /^dependencies: match$/m);
        put(path.join(base, LOCK), "edited\n");
        result = depsCheck();
        assert.equal(result.status, 8);
        assert.match(result.stdout, /^changed frontend\/package-lock\.json$/m);
        put(receiptFile, receipts.serializeReceipt(withoutFrontend(receipt)));
        assert.match(depsCheck().stdout, /^unreleased frontend\/package\.json$/m, "a receipt that does not carry it still says so");
    });
}

testWithoutFrontend();
testWithFrontend();
testFixtureShell();
testDeployBlocks();
testQuickBlock();
fs.mkdirSync(scratchRoot, { recursive: true });
testRootCheck();
testDepsCheck();
console.log("release frontend manifest regression: ok");
