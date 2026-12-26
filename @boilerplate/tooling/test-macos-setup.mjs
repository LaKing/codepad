// @DOC Exercise macOS setup in throwaway project directories. Optionally export a real tracked application without any instance data.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { acceptFrameworkSource, exportMac } from "./export-macos.mjs";
import { prepareRunner } from "../platform/defaults.mjs";
import { selectPort } from "../platform/doctor.mjs";
import { exportApp, newSource } from "../platform/export-app.mjs";
import { linkProject } from "../platform/link.mjs";
import { verifyLocalIdentity } from "../platform/local-tls.mjs";

const temporary = path.resolve("runtime/temporary");
fs.mkdirSync(temporary, { recursive: true });
const work = fs.mkdtempSync(path.join(temporary, "macos-setup."));
const framework = path.join(work, "framework");
const app = path.join(work, "app");
function linking() {
    const scope = {
        frameworkCollections: ["@boilerplate", "@demo-modules", "@base-modules"],
        applicationFiles: ["Example.mjs"],
        applicationCollections: ["app-modules"],
    };
    const write = (change = {}) => fs.writeFileSync(app + "/deployment-scope.json", JSON.stringify({ ...scope, ...change }));
    for (const dir of ["@boilerplate/tooling", "@demo-modules/one", "@base-modules/two"]) fs.mkdirSync(framework + "/" + dir, { recursive: true });
    fs.writeFileSync(framework + "/@boilerplate/tooling/framework-collections.txt", "@demo-modules\n@base-modules\n");
    fs.mkdirSync(app + "/app-modules", { recursive: true });
    fs.writeFileSync(app + "/Example.mjs", "export {};");
    const plan = () => linkProject(app, { framework });
    const apply = () => linkProject(app, { framework, apply: true });
    write({ frameworkCollections: ["@boilerplate", "../other"] });
    assert.throws(apply, /Invalid framework/);
    write({ applicationCollections: ["@demo-modules"] });
    assert.throws(apply, /Invalid application/);
    write();
    assert.equal(plan().length, 3);
    const boilerplate = app + "/@boilerplate";
    assert.ok(!fs.existsSync(boilerplate));
    fs.mkdirSync(app + "/@demo-modules");
    const partial = app + "/@demo-modules/one";
    fs.symlinkSync("../../framework/@base-modules/two", partial);
    assert.throws(apply, /Release scope refused/);
    assert.ok(!fs.existsSync(boilerplate));
    fs.unlinkSync(partial);
    fs.symlinkSync("../../framework/@demo-modules/one", partial);
    const create = fs.symlinkSync;
    try {
        fs.symlinkSync = (target, link, type) => {
            if (link.endsWith("/@base-modules")) throw new Error("fixture interruption");
            create(target, link, type);
        };
        assert.throws(apply, /fixture interruption/);
    } finally {
        fs.symlinkSync = create;
    }
    assert.ok(!fs.existsSync(boilerplate));
    assert.equal(apply().length, 2);
    assert.equal(fs.readlinkSync(boilerplate), "../framework/@boilerplate");
    assert.equal(fs.readlinkSync(partial), "../../framework/@demo-modules/one");
    assert.deepEqual(apply(), []);
}

function linuxInstaller() {
    if (process.platform !== "linux") return;
    const directory = framework + "/@boilerplate/platform/linux";
    fs.mkdirSync(directory, { recursive: true });
    fs.copyFileSync("@boilerplate/platform/linux/install.sh", directory + "/install.sh");
    fs.symlinkSync("@boilerplate/platform", framework + "/platform");
    // Record which instance and wrapper settings the Linux entry passes on without installing anything.
    fs.writeFileSync(framework + "/@boilerplate/install.sh", 'echo "${BASH_SOURCE[0]}|$service|$1"\n');
    for (const [root, entry] of [[framework, "platform/linux"], [app, "@boilerplate/platform/linux"]]) {
        const output = execFileSync("bash", ["-c", 'service=fixture; source "$1" probe', "_", root + "/" + entry + "/install.sh"], {
            cwd: work, encoding: "utf8",
        });
        assert.equal(output.trim(), root + "/@boilerplate/install.sh|fixture|probe");
    }
}

function localDefaults() {
    const runner = app + "/config/selftest-runner.json";
    prepareRunner(app);
    assert.equal(JSON.parse(fs.readFileSync(runner, "utf8")).boot, false);
    fs.writeFileSync(runner, '{"boot":true}');
    prepareRunner(app);
    assert.equal(fs.readFileSync(runner, "utf8"), '{"boot":true}');
    fs.unlinkSync(runner);
    fs.symlinkSync("../Example.mjs", runner);
    assert.throws(() => prepareRunner(app));
    assert.equal(fs.readFileSync(app + "/Example.mjs", "utf8"), "export {};");
}

function certificates() {
    const cert = app + "/runtime/cert";
    fs.mkdirSync(cert, { recursive: true });
    const issue = (name, san) => execFileSync("openssl", [
        "req", "-x509", "-nodes", "-newkey", "rsa:2048", "-keyout", name + ".key", "-out", name + ".crt",
        "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=" + san,
    ], { cwd: cert, stdio: "ignore" });
    assert.throws(() => verifyLocalIdentity(app), /owned TLS/);
    issue("localhost", "DNS:localhost");
    assert.throws(() => verifyLocalIdentity(app), /does not cover/);
    issue("local", "DNS:bp.localhost,DNS:*.bp.localhost");
    fs.renameSync(cert + "/local.crt", cert + "/localhost.crt");
    assert.throws(() => verifyLocalIdentity(app), /do not match/);
    fs.renameSync(cert + "/local.key", cert + "/localhost.key");
    verifyLocalIdentity(app);
}

function sourcePolicy() {
    assert.equal(acceptFrameworkSource("@boilerplate/platform/demo.c", false), true);
    for (const name of ["personal.txt", ".cache/tmp.sh", "settings.json"]) assert.equal(acceptFrameworkSource("@boilerplate/" + name, false), false);
    for (const name of [".env", ".env.local", "secrets/a.mjs", "db.key", "test.pem", "node_modules/a.js", "binding.node", "native.so.5"]) {
        assert.equal(acceptFrameworkSource("@boilerplate/" + name, true), false, name);
    }
    const collections = ["app-modules"];
    for (const name of ["app-modules/a/include/new.mjs", "app-modules/a/ui/New.vue", "macos-checks.txt"]) assert.equal(newSource(name, collections), true);
    for (const name of ["other/a.mjs", "secrets/a.mjs", "app-modules/.cache/new.mjs", "app-modules/a/runtime/file.js", "app-modules/a/.env", "app-modules/a/private.key"]) {
        assert.equal(newSource(name, collections), false, name);
    }
}

// A module-wise linked collection keeps its selection in the export; a copied module is reported.
function moduleSelection() {
    const app = path.join(work, "selection");
    const target = path.join(work, "selection-export");
    const base = path.join(work, "selection-framework");
    for (const name of ["one", "two", "three"]) fs.mkdirSync(path.join(base, "@base-modules", name), { recursive: true });
    fs.mkdirSync(path.join(base, "@boilerplate/tooling"), { recursive: true });
    fs.writeFileSync(path.join(base, "@boilerplate/tooling/framework-collections.txt"), "@base-modules\n");
    fs.mkdirSync(path.join(app, "@base-modules/two"), { recursive: true });
    fs.symlinkSync(path.join(base, "@base-modules/one"), path.join(app, "@base-modules/one"));
    fs.symlinkSync(path.join(base, "@boilerplate"), path.join(app, "@boilerplate"));
    const scope = { frameworkCollections: ["@boilerplate", "@base-modules"], applicationCollections: [], applicationFiles: ["app.mjs"] };
    fs.writeFileSync(path.join(app, "deployment-scope.json"), JSON.stringify(scope));
    fs.writeFileSync(path.join(app, "app.mjs"), "");
    execFileSync("git", ["init", "-q"], { cwd: app });
    execFileSync("git", ["add", "app.mjs", "deployment-scope.json"], { cwd: app });
    assert.deepEqual(exportApp(app, target, base).copies, ["@base-modules/two"]);
    assert.deepEqual(fs.readdirSync(path.join(target, "@base-modules")).sort(), ["one", "two"]);
    assert.equal(fs.realpathSync(path.join(target, "@base-modules/two")), fs.realpathSync(path.join(base, "@base-modules/two")));
}

function pairedExport(source) {
    const target = path.join(work, "snapshot");
    const result = exportMac(target, source);
    assert.ok(result.files > 0 && result.app.files > 0 && result.app.links > 0);
    const base = path.join(target, "v4");
    const project = path.join(target, "app");
    assert.deepEqual(linkProject(project, { framework: base }), []);
    assert.equal(fs.readlinkSync(path.join(project, "@boilerplate")), "../v4/@boilerplate");
    assert.equal(fs.readlinkSync(path.join(base, "version")), "@boilerplate/version");
    assert.ok(fs.existsSync(path.join(base, "@boilerplate/platform/darwin-packages.json")));
    assert.equal(fs.readlinkSync(path.join(base, "platform")), "@boilerplate/platform");
    for (const host of ["linux", "darwin"]) {
        const directory = path.join(base, "platform", host);
        fs.accessSync(path.join(directory, "install.sh"), fs.constants.X_OK);
        const guide = fs.realpathSync(path.join(directory, "README.md"));
        for (const [, target] of fs.readFileSync(guide, "utf8").matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)) {
            if (!target.includes("://")) fs.accessSync(path.resolve(path.dirname(guide), target), fs.constants.R_OK);
        }
    }
    for (const dir of [base, project]) {
        for (const name of [".env", ".git", "config", "datastore", "runtime", "secrets", "node_modules"]) assert.equal(fs.existsSync(path.join(dir, name)), false);
    }
    assert.throws(() => exportMac(target, source), { code: "EEXIST" });
    assert.ok(fs.existsSync(path.join(base, "DEMO.mjs")));
    const invalid = path.join(work, "invalid");
    assert.throws(() => exportMac(invalid, work), /new sibling/);
    assert.equal(fs.existsSync(invalid), false);
    process.stdout.write("Paired export checked " + result.files + " framework and " + result.app.files + " application files\n");
}

function exported(source) {
    const target = work + "/export";
    const { files, links } = exportApp(source, target);
    assert.ok(files > 0 && links > 0);
    assert.deepEqual(linkProject(target), []);
    if (fs.existsSync(path.join(source, "macos-checks.txt"))) assert.ok(fs.existsSync(path.join(target, "macos-checks.txt")));
    for (const name of [".env", ".git", "config", "datastore", "runtime", "secrets", "node_modules"]) assert.equal(fs.existsSync(target + "/" + name), false);
    assert.throws(() => exportApp(source, target), /new sibling/);
    process.stdout.write("Export checked " + files + " files and " + links + " links\n");
}

try {
    linking();
    linuxInstaller();
    localDefaults();
    certificates();
    sourcePolicy();
    moduleSelection();
    assert.equal(await selectPort(async () => true), 8443);
    assert.equal(await selectPort(async (port) => port === 18443), 18443);
    await assert.rejects(selectPort(async () => false), /busy/);
    if (process.argv[2] === "--app") {
        exported(process.argv[3]);
        pairedExport(process.argv[3]);
    }
    process.stdout.write("Native setup checks passed\n");
} finally {
    fs.rmSync(work, { recursive: true, force: true });
}
