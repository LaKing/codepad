// @DOC Isolated datastore adoption, preservation, path containment and standalone mail delivery regressions.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import net from "node:net";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { datastorePaths, assertDatastoreReady, createDatastore } from "../core/datastore-paths.mjs";
import { allocateShortRoot } from "../core/unix-sockets.mjs";
import { resolveStorage } from "../../@vuetiform-modules/vuetiform-files/include/resolveStorage.mjs";
import parseFiles from "../../@vuetiform-modules/vuetiform-files/vuetiform-document-parser/vuetiform-files.mjs";
import listFiles from "../../@vuetiform-modules/vuetiform-files/run/listFiles.mjs";
import removeFile, { isMarked } from "../../@vuetiform-modules/vuetiform-files/run/removeFile.mjs";

const execute = promisify(execFile);
const framework = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
// The fixture projects bind maildir sockets (the legacy and the datastore location): placed so they fit.
const placement = await allocateShortRoot({
    prefix: "ds-",
    checkout: framework,
    consumer: "test-datastore fixture",
    sockets: [{ path: "a/maildir/maildir.socket" }, { path: "a/datastore/maildir/maildir.socket" }, { path: "b/datastore/maildir/maildir.socket" }],
});
// datastorePaths() canonicalises, so the realpath is the spelling the sockets get.
const scratch = placement.verify(await fs.realpath(placement.root));
const migration = path.join(framework, "@boilerplate/tooling/migrate-datastore.sh");
const servers = [];

async function project(name) {
    const root = path.join(scratch, name);
    await fs.mkdir(root);
    await fs.symlink(path.join(framework, "@boilerplate"), path.join(root, "@boilerplate"));
    return datastorePaths(root);
}

async function write(root, name, data) {
    const target = path.join(root, name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, data);
}

async function listen(socketPath) {
    let received = "";
    // Answers like the maildir server: deliver.mjs exits 0 only on an "OK" verdict (maildir/module.md).
    const server = net.createServer({ allowHalfOpen: true }, (socket) => {
        socket.on("error", () => {}); // migrate-datastore's liveness probe connects and destroys at once
        socket.on("data", (chunk) => {
            received += chunk;
        });
        socket.on("end", () => socket.end("OK\n"));
    });
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(socketPath, resolve);
    });
    servers.push(server);
    return () => received;
}

try {
    const a = await project("a");
    const b = await project("b");
    await fs.symlink(a.cwd, path.join(scratch, "alias"));
    assert.deepEqual(datastorePaths(path.join(scratch, "alias")), a);
    assert.notEqual(a.documentFiles, b.documentFiles);
    await assert.rejects(execute(process.execPath, [path.join(framework, "@boilerplate/tooling/datastore-paths.mjs"), "create", scratch]));
    await assert.rejects(fs.access(path.join(scratch, "datastore")));
    for (const [name, content] of [
        ["mongodb/data/WiredTiger", "original store"],
        ["mongodb/DATA_PROVEN", "original proof"],
        ["maildir/new/email", "original email"],
        ["database/db/coll/id/files/one.txt", "original attachment"],
    ]) {
        await write(a.cwd, name, content);
    }
    assert.throws(() => assertDatastoreReady(a), /explicit datastore adoption/);
    await fs.symlink("one.txt", path.join(a.cwd, "database/db/coll/id/files/linked.txt"));
    await assert.rejects(execute("bash", [migration, "--dry-run", a.cwd]), /Review linked content/);
    await fs.unlink(path.join(a.cwd, "database/db/coll/id/files/linked.txt"));
    const inode = (await fs.stat(path.join(a.cwd, "mongodb/data/WiredTiger"))).ino;
    await execute("bash", [migration, "--dry-run", a.cwd]);
    await assert.rejects(fs.access(a.root));
    const active = await listen(path.join(a.cwd, "maildir/maildir.socket"));
    await assert.rejects(execute("bash", [migration, "--apply", a.cwd]), /Stop the writer/);
    assert.equal(active(), "");
    await new Promise((resolve) => servers[0].close(resolve));
    const applied = await execute("bash", [migration, "--apply", a.cwd]);
    assert.match(applied.stdout, /DATASTORE MIGRATION OK/);
    assertDatastoreReady(a);
    await execute("bash", [migration, "--apply", a.cwd]);
    assert.equal((await fs.stat(path.join(a.mongodbData, "WiredTiger"))).ino, inode);
    assert.equal(await fs.readFile(path.join(a.documentFiles, "db/coll/id/files/one.txt"), "utf8"), "original attachment");
    assert.equal(await fs.readFile(path.join(a.maildir, "new/email"), "utf8"), "original email");
    assert.equal(await fs.readFile(path.join(a.cwd, "runtime/mongodb/DATA_PROVEN"), "utf8"), "original proof");
    await assert.rejects(fs.access(path.join(a.cwd, "mongodb")));
    const preview = await project("preview");
    await write(preview.cwd, "mongodb/DATA_PROVEN", "preview proof");
    await write(preview.cwd, "datastore/database/mongodb-data/WiredTiger", "preview store");
    await execute("bash", [migration, "--apply", preview.cwd]);
    assertDatastoreReady(preview);
    assert.equal(await fs.readFile(path.join(preview.cwd, "runtime/mongodb/DATA_PROVEN"), "utf8"), "preview proof");
    assert.equal(await fs.readFile(path.join(preview.mongodbData, "WiredTiger"), "utf8"), "preview store");
    const split = await project("split");
    await write(split.mongodbData, "WiredTiger", "stationary store");
    const splitInode = (await fs.stat(split.mongodbData)).ino;
    for (const name of ["DATA_PROVEN", "SERVER_VERSION", "INITIALIZING", "MIGRATION_REQUIRED", "MIGRATED_FROM_DEFAULT", "mongod.conf", "mongosh", "log/old.log", "run/old.pid"]) {
        await write(split.mongodb, name, name);
    }
    assert.throws(() => assertDatastoreReady(split), /operational files/);
    await execute("bash", [migration, "--apply", split.cwd]);
    assertDatastoreReady(split);
    assert.equal((await fs.stat(split.mongodbData)).ino, splitInode);
    assert.deepEqual(await fs.readdir(split.mongodb), ["data"]);
    for (const name of ["DATA_PROVEN", "SERVER_VERSION", "INITIALIZING", "MIGRATION_REQUIRED", "MIGRATED_FROM_DEFAULT", "mongod.conf", "mongosh"]) {
        assert.equal(await fs.readFile(path.join(split.cwd, "runtime/mongodb", name), "utf8"), name);
    }
    assert.equal(await fs.readFile(path.join(split.cwd, "runtime/log/mongodb-legacy/datastore/old.log"), "utf8"), "log/old.log");
    assert.equal(await fs.readFile(path.join(split.cwd, "runtime/processes/mongodb-legacy/datastore/old.pid"), "utf8"), "run/old.pid");
    await execute("bash", [migration, "--apply", split.cwd]);
    await write(split.mongodb, "SERVER_VERSION", "conflicting version");
    await assert.rejects(execute("bash", [migration, "--apply", split.cwd]), /conflict/);
    assert.equal(await fs.readFile(path.join(split.mongodb, "SERVER_VERSION"), "utf8"), "conflicting version");
    const conflict = await project("mongo-conflict");
    await write(conflict.cwd, "mongodb/data/WiredTiger", "legacy store");
    await write(conflict.cwd, "datastore/database/mongodb-data/WiredTiger", "other store");
    await assert.rejects(execute("bash", [migration, "--apply", conflict.cwd]), /MongoDB data conflict/);
    assert.equal(await fs.readFile(path.join(conflict.cwd, "mongodb/data/WiredTiger"), "utf8"), "legacy store");
    await assert.rejects(fs.access(conflict.mongodb));
    const backupParent = path.join(a.cwd, "runtime/reports/datastore-migrations");
    const backup = path.join(backupParent, (await fs.readdir(backupParent))[0]);
    assert.equal(await fs.readFile(path.join(backup, "database/db/coll/id/files/one.txt"), "utf8"), "original attachment");
    assert.equal(await fs.readFile(path.join(backup, "mongodb/DATA_PROVEN"), "utf8"), "original proof");
    await write(a.cwd, "runtime/index/index.html", "generated");
    await execute("bash", [path.join(a.cwd, "@boilerplate/tooling/wipe-var.sh")], { cwd: a.cwd });
    await assert.rejects(fs.access(path.join(a.cwd, "runtime/index")));
    assert.equal(await fs.readFile(path.join(a.cwd, "runtime/mongodb/DATA_PROVEN"), "utf8"), "original proof");
    assert.equal(await fs.readFile(path.join(a.documentFiles, "db/coll/id/files/one.txt"), "utf8"), "original attachment");
    assert.equal(await fs.readFile(path.join(backup, "database/db/coll/id/files/one.txt"), "utf8"), "original attachment");
    await write(a.cwd, "database/conflict", "must retain");
    await assert.rejects(execute("bash", [migration, "--apply", a.cwd]), /conflict/);
    assert.equal(await fs.readFile(path.join(a.cwd, "database/conflict"), "utf8"), "must retain");
    await fs.rm(path.join(a.cwd, "database"), { recursive: true });
    await write(a.root, ".migration-in-progress", "interrupted\n");
    assert.throws(() => createDatastore(a), /incomplete/);
    await assert.rejects(execute("bash", [migration, "--apply", a.cwd]), /Incomplete earlier migration/);
    await fs.unlink(path.join(a.root, ".migration-in-progress"));
    createDatastore(b);
    globalThis.ß = { DATASTORE: a };
    assert.equal(resolveStorage(["database", "db", "coll", "id", "files"]).dirPath, path.join(a.documentFiles, "db/coll/id/files"));
    assert.equal(resolveStorage(["database", "..", "outside"]), null);
    const redirected = resolveStorage(["database", "db", "coll", "..", "other"]);
    assert.equal(redirected.collection, "other");
    assert.equal(redirected.dirPath, path.join(a.documentFiles, "db/other"));
    // The parser's module context: the shared derived-file suffixes and the two procedures it calls.
    const filesContext = { DERIVED_SUFFIXES: [".thumb.jpg"], run: {} };
    filesContext.run.listFiles = listFiles.bind(filesContext);
    filesContext.run.removeFile = Object.assign(removeFile.bind(filesContext), { isMarked });
    // The parser asks which directory the actor may list (vuetiform-files run/storageDirectory); this context has no
    // database and no actor, so it answers as for an actor without a relation scope: the lexical directory.
    filesContext.run.storageDirectory = async (resolved) => ({ status: "ok", directory: resolved.dirPath });
    const parsed = await parseFiles.call(filesContext, {
        value: ["one.txt"],
        vuetiform: { storagePath: ["database", "db", "coll", "id", "files"] },
    });
    assert.deepEqual(parsed, {}, "the parser must find existing files through the same datastore resolver");
    const receivedA = await listen(path.join(a.maildir, "maildir.socket"));
    const receivedB = await listen(path.join(b.maildir, "maildir.socket"));
    await fs.symlink(path.join(framework, "@system-modules"), path.join(b.cwd, "@system-modules"));
    const delivery = execFile(process.execPath, [path.join(b.cwd, "@system-modules/maildir/deliver.mjs")], { cwd: a.cwd });
    const delivered = new Promise((resolve, reject) => {
        delivery.once("error", reject);
        delivery.once("exit", (code) => (code === 0 ? resolve() : reject(new Error("delivery exit " + code))));
    });
    delivery.stdin.end("fixture message\n");
    await delivered;
    assert.equal(receivedA(), "");
    assert.equal(receivedB(), "fixture message\n");
    await fs.rm(b.documentFiles, { recursive: true });
    await fs.symlink(a.documentFiles, b.documentFiles);
    assert.throws(() => createDatastore(b), /local directory/);
    process.stdout.write("DATASTORE FIXTURES OK: adoption, backup, preservation, conflict/interruption refusal, aliases, isolation, file containment and mail delivery\n");
} finally {
    for (const server of servers) if (server.listening) await new Promise((resolve) => server.close(resolve));
    await fs.rm(scratch, { recursive: true, force: true });
}
