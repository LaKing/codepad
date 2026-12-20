// @DOC Shared durable-store locations, migration guards and project-local directory creation.
import fs from "node:fs";
import path from "node:path";
import { runtimePaths } from "./runtime-paths.mjs";

// Pure layout for read-only ownership probes, including incomplete project fixtures.
// This computes names; it does not authorize creation or certify a project root.
export function datastoreLayout(project) {
    const cwd = path.resolve(project);
    const root = path.join(cwd, "datastore");
    const database = path.join(root, "database");
    return Object.freeze({ cwd, root, maildir: path.join(root, "maildir"), database,
        mongodbData: path.join(root, "mongodb", "data"), documentFiles: path.join(database, "document-files"),
        mongodb: path.join(root, "mongodb") });
}

export function datastorePaths(project = process.cwd()) {
    return datastoreLayout(runtimePaths(project).cwd);
}

export function assertDatastoreLocal(paths) {
    for (const target of [paths.root, paths.database, paths.maildir, paths.mongodb, paths.mongodbData, paths.documentFiles]) {
        let stat;
        try { stat = fs.lstatSync(target); } catch (error) {
            if (error.code === "ENOENT") continue;
            throw error;
        }
        if (!stat.isDirectory() || fs.realpathSync(target) !== target) {
            throw new Error("Datastore directory must be a local directory: " + target);
        }
    }
}

export function assertDatastoreReady(paths) {
    assertDatastoreLocal(paths);
    if (fs.existsSync(path.join(paths.root, ".migration-in-progress"))) {
        throw new Error("Datastore migration is incomplete; inspect datastore/.migration-in-progress and its backup manifest before recovery");
    }
    if (fs.existsSync(paths.mongodb) && fs.readdirSync(paths.mongodb).some((name) => name !== "data")) {
        throw new Error("MongoDB operational files need explicit datastore adoption into runtime; stop this project and run bash @boilerplate/tooling/migrate-datastore.sh --apply " + paths.cwd);
    }
    for (const legacy of ["maildir", "database", "mongodb", "datastore/database/mongodb-data"]) {
        try { fs.lstatSync(path.join(paths.cwd, legacy)); } catch (error) {
            if (error.code === "ENOENT") continue;
            throw error;
        }
        throw new Error("Legacy " + legacy + " needs explicit datastore adoption; stop this project and run bash @boilerplate/tooling/migrate-datastore.sh --apply " + paths.cwd);
    }
}

export function createDatastore(paths) {
    assertDatastoreReady(paths);
    // MongoDB alone creates its data directory after its ownership gate.
    for (const target of [paths.root, paths.database, paths.maildir, paths.documentFiles]) {
        fs.mkdirSync(target, { recursive: true });
    }
}
