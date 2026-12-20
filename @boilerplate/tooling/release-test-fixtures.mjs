// @DOC Fixture Git repositories, candidates and deploy-script blocks shared by the release regressions (test-release-frontend.mjs, test-release-adoption.mjs); nothing runs on import.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { prepare } from "./release-image.mjs";
import * as receipts from "./release-receipt.mjs";

// Fixture Git repositories and deployment trees live under the checkout's runtime/temporary, removed after each test.
export const tooling = path.dirname(fileURLToPath(import.meta.url));
export const scratchRoot = path.resolve("runtime/temporary");
// Bash can read ~/.bashrc when stdin is a socket. A deployment profile can change cwd before the first command.
// Privileged mode also ignores BASH_ENV. The process keeps the test user's permissions.
export const fixtureShell = ["--norc", "-p", "-c"];
const git = (repo, ...args) => execFileSync("git", ["-C", repo, ...args], { stdio: ["ignore", "pipe", "pipe"] });
export const MANIFEST = "frontend/package.json";
export const LOCK = "frontend/package-lock.json";
export const BASE_ROOTS = ["App.mjs", "deployment-scope.json"];
export const owned = { [MANIFEST]: '{"name":"app-frontend"}\n', [LOCK]: '{"lockfileVersion":3}\n' };

export function put(file, text) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
}

// A framework repository and an application linking its collection whole; `files` are committed in the application.
export function fixture(root, { scope = {}, files = {} } = {}) {
    const framework = path.join(root, "framework");
    const application = path.join(root, "application");
    for (const repo of [framework, application]) {
        fs.mkdirSync(repo);
        git(repo, "init", "-q");
        git(repo, "config", "user.name", "Release fixture");
        git(repo, "config", "user.email", "release@selftest.invalid");
    }
    put(path.join(framework, "@example-modules/module.mjs"), "export default 1;\n");
    put(path.join(application, "App-modules/module.mjs"), "export default 2;\n");
    put(path.join(application, "App.mjs"), "// fixture\n");
    put(
        path.join(application, "deployment-scope.json"),
        JSON.stringify({ frameworkCollections: ["@example-modules"], applicationCollections: ["App-modules"], applicationFiles: ["App.mjs"], ...scope }),
    );
    for (const [name, text] of Object.entries(files)) put(path.join(application, name), text);
    for (const repo of [framework, application]) {
        git(repo, "add", ".");
        git(repo, "commit", "-qm", "fixture");
    }
    fs.symlinkSync(path.join(framework, "@example-modules"), path.join(application, "@example-modules"));
    return { framework, application };
}

export function withScratch(body) {
    fs.mkdirSync(scratchRoot, { recursive: true });
    const directory = fs.mkdtempSync(path.join(scratchRoot, "release-test-"));
    try {
        body(directory);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
}

let serial = 0;
export const nextSerial = () => serial++;
export function release(repos, root, worktree) {
    const output = path.join(root, "candidate-" + serial++);
    prepare({ ...repos, output, worktree });
    return { candidate: output, receipt: receipts.verify(output) };
}

export const frontendKeys = (receipt) => Object.keys(receipt.files).filter((name) => name.startsWith("frontend/"));
// The receipt an older release wrote: the same tree without the carried frontend manifest.
export const withoutFrontend = (receipt) => ({
    ...receipt,
    rootFiles: BASE_ROOTS,
    files: Object.fromEntries(Object.entries(receipt.files).filter(([name]) => !name.startsWith("frontend/"))),
});
export const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null);

// The marked blocks of the deploy scripts, run as written in a fixture project: runuser is stubbed (the test is one
// user), and the candidate image's release-image.mjs (a fixture image holds no @boilerplate) is this checkout's.
export function block(script, label) {
    const text = fs.readFileSync(path.join(tooling, script), "utf8");
    const match = new RegExp("^# BEGIN " + label + "\\n([\\s\\S]*?)^# END " + label + "$", "m").exec(text);
    assert.ok(match, script + " has a " + label + " block");
    return match[1];
}
export function runBlocks(project, variables, ...blocks) {
    const prologue = [
        "set -Eeuo pipefail",
        '[[ . -ef "$FIXTURE_PROJECT" ]] || { echo "Wrong fixture directory" >&2; exit 1; }',
        'runuser() { shift 3; "$@"; }',
        'node() { if [[ $1 == */image/@boilerplate/tooling/release-image.mjs ]]; then shift; set -- "$TOOLING/release-image.mjs" "$@"; fi; "$NODE" "$@"; }',
        'source "$TOOLING/release-roots.sh"',
        'mapfile -t roots < <("$NODE" "$TOOLING/release-image.mjs" roots "$candidate/receipt.json")',
        "adopted=()",
    ];
    const env = { ...process.env, TOOLING: tooling, NODE: process.execPath, ...variables, FIXTURE_PROJECT: project };
    return execFileSync("bash", [...fixtureShell, [...prologue, ...blocks].join("\n")], { cwd: project, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}
