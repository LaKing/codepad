// @DOC Offline release image regression: worktree and committed snapshots, Python-identical receipt bytes, deployed drift, system packages and quick-deploy blockers.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { prepare } from "./release-image.mjs";
import * as receipts from "./release-receipt.mjs";

// Fixture Git repositories live under the checkout's runtime/temporary and are removed after each test.
const scratchRoot = path.resolve("runtime/temporary");
fs.mkdirSync(scratchRoot, { recursive: true });
const git = (repo, ...args) => execFileSync("git", ["-C", repo, ...args], { stdio: ["ignore", "pipe", "pipe"] });

function put(file, text) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
}

// A framework repository with @example-modules and an application repository that links it whole, as checkouts do.
function fixtureRepos(root, scope, extra = () => {}) {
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
    put(path.join(application, "deployment-scope.json"), JSON.stringify({ frameworkCollections: ["@example-modules"], applicationCollections: ["App-modules"], applicationFiles: ["App.mjs"], ...scope }));
    extra(framework, application);
    for (const repo of [framework, application]) {
        git(repo, "add", ".");
        git(repo, "commit", "-qm", "fixture");
    }
    fs.symlinkSync(path.join(framework, "@example-modules"), path.join(application, "@example-modules"));
    return { framework, application };
}

function withScratch(prefix, body) {
    const directory = fs.mkdtempSync(path.join(scratchRoot, prefix));
    try {
        body(directory);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
}

function testWorktreeSnapshot() {
    withScratch("release-worktree-test-", (root) => {
        const { framework, application } = fixtureRepos(root, { preservedCollectionPaths: ["App-modules/artwork"] }, (framework, application) => {
            put(path.join(framework, "@example-modules/removed.mjs"), "committed, then deleted\n");
            put(path.join(framework, ".gitignore"), "node_modules/\n");
            put(path.join(application, "App-modules/artwork/host.png"), "host-owned");
        });
        // Other editors' uncommitted work: a change, a new file, a deletion.
        put(path.join(framework, "@example-modules/module.mjs"), "export default 'edited';\n");
        put(path.join(framework, "@example-modules/new.mjs"), "export default 'new';\n");
        fs.rmSync(path.join(framework, "@example-modules/removed.mjs"));
        put(path.join(framework, "@example-modules/node_modules/dep.js"), "ignored\n");
        const output = path.join(root, "candidate");
        prepare({ framework, application, output, worktree: true });
        const receipt = receipts.verify(output);
        const image = path.join(output, "image");
        assert.equal(receipt.source, "worktree");
        assert.deepEqual(receipt.uncommitted, { framework: 3, application: 0 });
        assert.equal(fs.readFileSync(path.join(image, "@example-modules/module.mjs"), "utf8"), "export default 'edited';\n");
        assert.ok(fs.existsSync(path.join(image, "@example-modules/new.mjs")));
        assert.ok(!fs.existsSync(path.join(image, "@example-modules/removed.mjs")), "a deleted file does not ship");
        assert.ok(!fs.existsSync(path.join(image, "@example-modules/node_modules")), "ignored state does not ship");
        assert.ok(!fs.existsSync(path.join(image, "App-modules/artwork")), "preserved host artifacts do not ship");
        assert.deepEqual(Object.keys(receipt.files).sort(), ["@example-modules/module.mjs", "@example-modules/new.mjs", "App-modules/module.mjs", "App.mjs", "deployment-scope.json"]);
    });
}

function testCommittedImageAndDrift() {
    withScratch("release-image-test-", (root) => {
        const { framework, application } = fixtureRepos(root, {});
        const code = path.join(framework, "@example-modules/module.mjs");
        const args = { framework, application, output: path.join(root, "candidate") };
        put(code, "dirty\n");
        assert.throws(() => prepare(args), /Uncommitted/);
        put(code, "export default 1;\n");
        const untracked = path.join(framework, "@example-modules/untracked.mjs");
        put(untracked, "untracked\n");
        assert.throws(() => prepare(args), /Uncommitted/);
        fs.rmSync(untracked);
        put(path.join(application, "secrets/token"), "must never ship");
        prepare(args);
        const receipt = receipts.verify(args.output);
        const image = fs.realpathSync(path.join(args.output, "image"));
        assert.equal(Object.keys(receipt.files).length, 4);
        assert.ok(!fs.existsSync(path.join(image, "secrets")));
        receipts.verifyDeployed(args.output, image);
        const extra = path.join(image, "@example-modules/untracked.mjs");
        put(extra, "unexpected");
        assert.throws(() => receipts.verifyDeployed(args.output, image), /Unexpected deployed file/);
        fs.rmSync(extra);
        const artifact = path.join(image, "App-modules/artwork/source.png");
        put(artifact, "host-owned artwork");
        receipt.preservedCollectionPaths = ["App-modules/artwork"];
        fs.writeFileSync(path.join(args.output, "receipt.json"), JSON.stringify(receipt));
        receipts.verifyDeployed(args.output, image);
        receipt.preservedCollectionPaths = ["App-modules/module.mjs"];
        assert.throws(() => receipts.preservedPaths(receipt), /overlaps committed/);
        fs.rmSync(artifact);
        fs.writeFileSync(path.join(image, "App.mjs"), "tampered");
        assert.throws(() => receipts.verify(args.output), /differs/);
        for (const value of ["/etc/passwd", "../state", "code/../../state"]) assert.throws(() => receipts.safePath(value), /Unsafe/);
        const scopeFile = path.join(application, "deployment-scope.json");
        const scope = JSON.parse(fs.readFileSync(scopeFile, "utf8"));
        scope.applicationCollections.push("config");
        fs.writeFileSync(scopeFile, JSON.stringify(scope));
        git(application, "add", "deployment-scope.json");
        git(application, "commit", "-qm", "invalid scope fixture");
        assert.throws(() => prepare({ ...args, output: path.join(root, "invalid-scope") }), /Instance state/);
    });
}

function testSystemPackageScripts() {
    withScratch("release-packages-test-", (root) => {
        const tree = (name, files) => {
            for (const [relative, text] of Object.entries(files)) put(path.join(root, name, relative), text);
            return { files: receipts.inventory(path.join(root, name)) };
        };
        const previous = tree("previous", {
            "@a-modules/unchanged/dnf.sh": "dnf -y install a\n",
            "@a-modules/changed/dnf.sh": "dnf -y install b\n",
            "@a-modules/removed/dnf.sh": "dnf -y install c\n",
            "@a-modules/plain/module.mjs": "export default 1;\n",
        });
        const receipt = tree("new", {
            "@a-modules/unchanged/dnf.sh": "dnf -y install a\n",
            "@a-modules/changed/dnf.sh": "dnf -y install b b-extra\n",
            "@a-modules/added/dnf.sh": "dnf -y install d\n",
            "@a-modules/added/tooling/dnf.sh": "not a module script\n",
            "@a-modules/plain/module.mjs": "export default 2;\n",
            "App-modules/added/dnf.sh": "dnf -y install e\n",
        });
        const changed = ["@a-modules/added/dnf.sh", "@a-modules/changed/dnf.sh", "App-modules/added/dnf.sh"];
        assert.deepEqual(receipts.systemPackageScripts(receipt, previous), changed, "new and changed run; unchanged, removed and nested scripts do not");
        assert.deepEqual(receipts.systemPackageScripts(receipt, receipt), [], "an unchanged tree runs none");
        const pin = (major) => ({ files: { "@boilerplate/node-version": { sha256: major }, "@installation-modules/nodejs/dnf.sh": { sha256: "same" }, "@a-modules/other/dnf.sh": { sha256: "same" } } });
        assert.deepEqual(receipts.systemPackageScripts(pin("26"), pin("22")), ["@installation-modules/nodejs/dnf.sh"], "a changed Node pin runs the unchanged Node installer alone");
        assert.deepEqual(receipts.systemPackageScripts(pin("26"), pin("26")), [], "an unchanged pin runs nothing");
        const policy = (sha256) => ({ files: { "@installation-modules/mongodb/version-policy.sh": { sha256 }, "@installation-modules/mongodb/dnf.sh": { sha256: "same" }, "@installation-modules/nodejs/dnf.sh": { sha256: "same" } } });
        assert.deepEqual(receipts.systemPackageScripts(policy("8.3.18"), policy("8.3.8")), ["@installation-modules/mongodb/dnf.sh"], "a changed MongoDB decision runs the unchanged MongoDB installer alone");
        const all = ["@a-modules/added/dnf.sh", "@a-modules/changed/dnf.sh", "@a-modules/unchanged/dnf.sh", "App-modules/added/dnf.sh"];
        assert.deepEqual(receipts.systemPackageScripts(receipt, null), all, "without a previous receipt every module script runs");
        assert.equal(receipts.readPreviousReceipt(path.join(root, "absent.json")), null);
        fs.writeFileSync(path.join(root, "previous.json"), JSON.stringify(previous));
        assert.deepEqual(receipts.readPreviousReceipt(path.join(root, "previous.json")), previous);
        fs.writeFileSync(path.join(root, "invalid.json"), "{}");
        assert.throws(() => receipts.readPreviousReceipt(path.join(root, "invalid.json")), /Invalid previous receipt/);
    });
}

function testQuickDeployBlockers() {
    const receipt = (files, extra = {}) => ({
        collections: ["@a-modules"],
        rootFiles: ["App.mjs"],
        preservedCollectionPaths: [],
        files: Object.fromEntries(Object.entries(files).map(([name, digest]) => [name, { sha256: digest, mode: 0o644 }])),
        ...extra,
    });
    const previous = receipt({ "@a-modules/m/module.mjs": "1", "@a-modules/m/package.json": "p", "@a-modules/m/dnf.sh": "d" });
    const codeOnly = receipt({ "@a-modules/m/module.mjs": "2", "@a-modules/m/package.json": "p", "@a-modules/m/dnf.sh": "d", "@a-modules/m/vue/New.vue": "n" });
    assert.deepEqual(receipts.quickDeployBlockers(codeOnly, previous), [], "changed and added code alone is quick");
    const installs = receipt({ "@a-modules/m/module.mjs": "1", "@a-modules/m/package.json": "p2", "@a-modules/n/npm.sh": "s" });
    const expected = ["changed: @a-modules/m/dnf.sh", "changed: @a-modules/m/package.json", "changed: @a-modules/n/npm.sh"];
    assert.deepEqual(receipts.quickDeployBlockers(installs, previous), expected, "changed, added and removed install files each block");
    assert.deepEqual(receipts.quickDeployBlockers({ ...previous, collections: ["@a-modules", "@b-modules"] }, previous), ["collections differ"]);
    assert.deepEqual(receipts.quickDeployBlockers(previous, null), ["no deployed receipt to compare with"]);
}

// Python json.dumps(input, indent=2, sort_keys=True) + "\n", generated once from the Python implementation:
// control characters, 0x7f, U+2028, U+FFFF, an astral character, Hungarian text, an empty object and list, a
// newline inside a string, and keys whose code-point order differs from UTF-16 order.
const GOLDEN_INPUT =
    "{\"files\": {\"z/\\u0151.mjs\": {\"sha256\": \"ab\", \"mode\": 420}, \"a/\\ud83d\\ude00.txt\": {\"sha256\": \"cd\", \"mode\": 493}, \"\\ue000x\": {\"mode\": 0}, \"a b\\\"q\\\\\": {\"mode\": 1}}, \"ctrl\": \"\\u0000\\u0001\\u0007\\b\\t\\n\\u000b\\f\\r\\u001b\\u001f\\u007f\\u0080\\u2028\\uffff\", \"order\": {\"\\ue000k\": 1, \"\\ud83d\\ude00k\": 2, \"\\uffffk\": 3}, \"nl\": \"line1\\nline2\", \"empty\": {}, \"list\": [], \"nested\": {\"b\": [1, {\"y\": 2, \"x\": []}], \"a\": \"\\u00c1rv\\u00edzt\\u0171r\\u0151\"}, \"schema\": 1, \"neg\": -3, \"big\": 12345678901234}";
const GOLDEN_OUTPUT = [
    "{",
    "  \"big\": 12345678901234,",
    "  \"ctrl\": \"\\u0000\\u0001\\u0007\\b\\t\\n\\u000b\\f\\r\\u001b\\u001f\\u007f\\u0080\\u2028\\uffff\",",
    "  \"empty\": {},",
    "  \"files\": {",
    "    \"a b\\\"q\\\\\": {",
    "      \"mode\": 1",
    "    },",
    "    \"a/\\ud83d\\ude00.txt\": {",
    "      \"mode\": 493,",
    "      \"sha256\": \"cd\"",
    "    },",
    "    \"z/\\u0151.mjs\": {",
    "      \"mode\": 420,",
    "      \"sha256\": \"ab\"",
    "    },",
    "    \"\\ue000x\": {",
    "      \"mode\": 0",
    "    }",
    "  },",
    "  \"list\": [],",
    "  \"neg\": -3,",
    "  \"nested\": {",
    "    \"a\": \"\\u00c1rv\\u00edzt\\u0171r\\u0151\",",
    "    \"b\": [",
    "      1,",
    "      {",
    "        \"x\": [],",
    "        \"y\": 2",
    "      }",
    "    ]",
    "  },",
    "  \"nl\": \"line1\\nline2\",",
    "  \"order\": {",
    "    \"\\ue000k\": 1,",
    "    \"\\uffffk\": 3,",
    "    \"\\ud83d\\ude00k\": 2",
    "  },",
    "  \"schema\": 1",
    "}",
    "",
].join("\n");

// A receipt as an older release wrote it: no source/uncommitted/preserved keys, a non-ASCII name escaped.
const OLD_RECEIPT = [
    "{",
    '  "collections": [',
    '    "App-modules"',
    "  ],",
    '  "files": {',
    '    "App-modules/\\u00e1rv.mjs": {',
    '      "mode": 420,',
    '      "sha256": "73cb3858a687a8494ca3323053016282f3dad39d42cf62ca4e79dda2aac7d9ac"',
    "    }",
    "  },",
    '  "rootFiles": [],',
    '  "schema": 1',
    "}",
    "",
].join("\n");

function testReceiptBytes() {
    assert.equal(receipts.serializeReceipt(JSON.parse(GOLDEN_INPUT)), GOLDEN_OUTPUT, "receipt bytes match Python's json.dumps");
    assert.equal(receipts.serializeReceipt(JSON.parse(OLD_RECEIPT)), OLD_RECEIPT, "an older receipt re-serializes to the same bytes");
    withScratch("release-old-receipt-test-", (root) => {
        const file = path.join(root, "image/App-modules/\u00e1rv.mjs");
        put(file, "x\n");
        fs.chmodSync(file, 0o644);
        fs.writeFileSync(path.join(root, "receipt.json"), OLD_RECEIPT);
        const old = receipts.verify(root);
        receipts.verifyDeployed(root, fs.realpathSync(path.join(root, "image")));
        assert.deepEqual(receipts.readPreviousReceipt(path.join(root, "receipt.json")), old);
        assert.deepEqual(receipts.systemPackageScripts(old, old), []);
        assert.deepEqual(receipts.quickDeployBlockers(old, old), []);
        assert.deepEqual(receipts.quickDeployBlockers({ ...old, preservedCollectionPaths: [] }, old), ["preservedCollectionPaths differ"], "a missing key differs from []");
    });
    // Any file name is a file: "__proto__" and "constructor" are recorded, verified and compared like the rest.
    withScratch("release-proto-test-", (root) => {
        for (const name of ["__proto__", "constructor"]) put(path.join(root, "image", name), name + "\n");
        const files = receipts.inventory(path.join(root, "image"));
        assert.deepEqual(Object.keys(files), ["__proto__", "constructor"]);
        fs.writeFileSync(path.join(root, "receipt.json"), receipts.serializeReceipt({ schema: 1, collections: [], rootFiles: ["__proto__", "constructor"], files }));
        receipts.verify(root);
        fs.writeFileSync(path.join(root, "image/__proto__"), "tampered\n");
        assert.throws(() => receipts.verify(root), /differs/, "a tampered __proto__ file fails verification");
    });
}

const tests = [testWorktreeSnapshot, testCommittedImageAndDrift, testSystemPackageScripts, testQuickDeployBlockers, testReceiptBytes];
for (const test of tests) test();
console.log(tests.length + " release image tests passed");
