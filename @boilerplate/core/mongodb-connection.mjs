// @DOC Resolves the instance MongoDB root, Unix socket and connection URL; the URL carries the instance credential from secrets/mongodb-credentials.json and is secret-bearing — log only `redactConnectionURL()` or the socket path.
// Core, not the db module: standalone tools (restore.sh, the databases/database/collections tooling,
// delete-database) need the same URL as the running application without a thread. Module code reads it
// as `ß.MONGODB_CONNECTION` (published by @boilerplate/thread.mjs). The per-thread pool size stays in
// @database-modules/db/include/mongodbPaths.mjs.
import fs from "node:fs";
import path from "node:path";
import { runtimePaths } from "./runtime-paths.mjs";
import { secretsDirectory } from "./secrets-directory.mjs";

const PASSWORD = /^[a-f0-9]{64}$/;

// The instance credential's file name and user, and the strict rule a stored credential must meet. Here, not in
// @installation-modules/mongodb/credentials.mjs (which re-exports them), so a standalone tool elsewhere validates a
// credential by the same rule through a core import. mongodbCredentials() below keeps its own, looser read.
export const MONGODB_CREDENTIALS_FILE = "mongodb-credentials.json";
export const MONGODB_USER = "boilerplate";

export function validMongodbCredential(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value) && value.user === MONGODB_USER && PASSWORD.test(value.password) && (value.authSource === undefined || value.authSource === "admin");
}

// The credential the running application authenticates with, or null when the
// file is absent (the server then refuses every authorized operation; startup
// already stopped with instructions in that case).
export function mongodbCredentials() {
    try {
        const value = JSON.parse(fs.readFileSync(path.join(secretsDirectory(), MONGODB_CREDENTIALS_FILE), "utf8"));
        return value && typeof value === "object" && typeof value.user === "string" && PASSWORD.test(value.password) ? { user: value.user, password: value.password } : null;
    } catch {
        return null;
    }
}

export function redactConnectionURL(text) {
    return String(text).replace(/(mongodb(?:\+srv)?:\/\/[^:/@\s]+:)[^@\s]+@/g, "$1***@");
}

export function mongodbRoot() {
    return runtimePaths().mongodb;
}

export function mongodbSocketPath() {
    return path.join(runtimePaths().processes, "mongodb", "mongod.sock");
}

export function mongodbConnectionURL() {
    const credential = mongodbCredentials();
    const auth = credential ? encodeURIComponent(credential.user) + ":" + encodeURIComponent(credential.password) + "@" : "";
    return "mongodb://" + auth + encodeURIComponent(mongodbSocketPath()) + "/?authSource=admin";
}
