// @DOC Offline runtime regression fixtures: project isolation, log history, TLS identity and bounded migration.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { runtimePaths, createRuntime, startRun, startAttempt, currentRun } from "../core/runtime-paths.mjs";
import { checked as ensureCertificates } from "../../@installation-modules/certificates/run/ensure.mjs";

const execute = promisify(execFile);
const framework = fileURLToPath(new URL("../", import.meta.url));
const scratchRoot = path.resolve("runtime/temporary");
await fs.mkdir(scratchRoot, { recursive: true });
const scratch = await fs.mkdtemp(path.join(scratchRoot, "runtime-regression-"));

async function project(name) {
    const root = path.join(scratch, name);
    await fs.mkdir(root);
    await fs.symlink(framework, path.join(root, "@boilerplate"));
    return runtimePaths(root);
}

try {
    const a = await project("a");
    const b = await project("b");
    await fs.symlink(a.cwd, path.join(scratch, "alias"));
    assert.deepEqual(runtimePaths(path.join(scratch, "alias")), a);
    assert.notEqual(a.root, b.root);
    const invalid = path.join(scratch, "invalid");
    await fs.mkdir(invalid);
    assert.throws(() => runtimePaths(invalid));
    await assert.rejects(fs.access(path.join(invalid, "runtime")));
    const shell = await execute("node", [path.join(framework, "tooling/runtime-paths.mjs"), "paths", a.cwd], { env: { ...process.env, VAR: b.root }, cwd: b.cwd });
    assert.deepEqual(shell.stdout.trim().split("\n"), Object.values(a));
    const foreign = await project("foreign");
    await fs.symlink(b.cwd, foreign.root);
    assert.throws(() => createRuntime(foreign), /project-local/);
    await assert.rejects(fs.access(path.join(b.cwd, "index")));

    const first = startRun(a);
    assert.equal(a.documentation, path.join(a.root, "application-documentation"));
    assert.equal(await fs.realpath(a.frameworkDocumentation), await fs.realpath(path.join(framework, "documentation")));
    const conflicting = await project("conflicting-docs");
    await fs.mkdir(conflicting.frameworkDocumentation, { recursive: true });
    assert.throws(() => createRuntime(conflicting), /destination conflict/);
    const firstAttempt = startAttempt(first, "DEMO", "admin");
    await fs.writeFile(path.join(firstAttempt, ".dependencies"), "original");
    const secondAttempt = startAttempt(first, "DEMO", "admin");
    assert.notEqual(firstAttempt, secondAttempt);
    const second = startRun(a);
    assert.equal(currentRun(a), second);
    assert.notEqual(first, second);
    assert.equal(await fs.realpath(path.join(a.cwd, "project.log")), path.join(second, "project.log"));
    const logConflict = await project("log-conflict");
    await fs.writeFile(path.join(logConflict.cwd, "project.log"), "keep");
    assert.throws(() => createRuntime(logConflict), /Project log destination conflict/);
    assert.equal(await fs.readFile(path.join(logConflict.cwd, "project.log"), "utf8"), "keep");
    await fs.appendFile(path.join(first, "project.log"), "writer stays with first run");
    assert.equal(await fs.readFile(path.join(second, "project.log"), "utf8"), "");
    assert.equal(await fs.readFile(path.join(firstAttempt, ".dependencies"), "utf8"), "original");
    assert.equal(path.dirname(startRun(b)), b.log);

    const pairs = await Promise.all(Array.from({ length: 5 }, () => ensureCertificates(a.cert)));
    for (const pair of pairs) assert.deepEqual(pair, pairs[0]);
    assert.equal((await fs.stat(path.join(a.cert, "localhost.key"))).mode & 0o777, 0o600);
    assert.deepEqual(await ensureCertificates(a.cert), pairs[0]);
    const partial = path.join(scratch, "partial-cert");
    await fs.mkdir(partial);
    await fs.writeFile(path.join(partial, "localhost.key"), pairs[0].key, { mode: 0o600 });
    await assert.rejects(ensureCertificates(partial), /incomplete/);
    assert.deepEqual(await fs.readFile(path.join(partial, "localhost.key")), pairs[0].key);
    const malformed = path.join(scratch, "malformed-cert");
    await fs.mkdir(malformed);
    await fs.writeFile(path.join(malformed, "localhost.key"), "invalid");
    await fs.writeFile(path.join(malformed, "localhost.crt"), "invalid");
    await assert.rejects(ensureCertificates(malformed), /malformed/);
    const otherPair = await ensureCertificates(b.cert);
    await fs.writeFile(path.join(malformed, "localhost.key"), pairs[0].key);
    await fs.writeFile(path.join(malformed, "localhost.crt"), otherPair.cert);
    await assert.rejects(ensureCertificates(malformed), /mismatched/);

    const migrate = path.join(framework, "tooling/migrate-runtime.sh");
    const c = await project("migration");
    await fs.mkdir(path.join(c.cwd, "index"));
    await fs.writeFile(path.join(c.cwd, "index/index.html"), "old build");
    await fs.mkdir(path.join(c.cwd, "var"));
    await fs.writeFile(path.join(c.cwd, "var/project.log"), "historical evidence");
    await fs.writeFile(path.join(c.cwd, "var/unknown"), "keep");
    await fs.symlink(a.cert, path.join(c.cwd, "cert"));
    await fs.mkdir(path.join(c.cwd, "runtime/documentation"), { recursive: true });
    await fs.writeFile(path.join(c.cwd, "runtime/documentation/namespace-map.md"), "generated map");
    await execute("bash", [migrate, "--dry-run", c.cwd]);
    await fs.access(path.join(c.cwd, "index/index.html"));
    await execute("bash", [migrate, "--apply", c.cwd]);
    await execute("bash", [migrate, "--apply", c.cwd]);
    assert.equal(await fs.readFile(path.join(c.documentation, "namespace-map.md"), "utf8"), "generated map");
    assert.equal(await fs.realpath(c.frameworkDocumentation), await fs.realpath(a.frameworkDocumentation));
    assert.equal(await fs.readFile(path.join(c.index, "index.html"), "utf8"), "old build");
    assert.equal(await fs.realpath(c.cert), a.cert);
    assert.deepEqual(await ensureCertificates(c.cert), pairs[0]);
    assert.equal(await fs.readFile(path.join(c.log, "legacy/project.log"), "utf8"), "historical evidence");
    await fs.mkdir(path.join(c.cwd, "index"));
    await assert.rejects(execute("bash", [migrate, "--apply", c.cwd]), /conflict/);
    assert.equal(await fs.readFile(path.join(c.index, "index.html"), "utf8"), "old build");
    await fs.rmdir(path.join(c.cwd, "index"));
    createRuntime(c);
    const retainedRun = startRun(c);
    await fs.writeFile(path.join(c.reports, "retain.txt"), "report");
    await execute("bash", [path.join(c.cwd, "@boilerplate/tooling/wipe-var.sh")], { cwd: c.cwd });
    await assert.rejects(fs.access(c.index));
    assert.equal(await fs.readFile(path.join(c.reports, "retain.txt"), "utf8"), "report");
    await fs.access(path.join(retainedRun, "project.log"));
    assert.deepEqual(await ensureCertificates(c.cert), pairs[0]);
    process.stdout.write("RUNTIME FIXTURES OK: roots, aliases, isolation, run/attempt history, concurrent TLS, reuse/refusal and migration\n");
} finally {
    await fs.rm(scratch, { recursive: true, force: true });
}
