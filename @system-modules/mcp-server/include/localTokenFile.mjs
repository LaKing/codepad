// @DOC The local MCP token file (config@mcp/localToken.mjs declares it): validated read, durable owner-only publication, the one-time binding to the local principal, and the operator's explicit compare-and-swap rebind.
// Shared by the mcp-principal module's provisioning (through module@mcp.mjs's bindTokenFile) and the framework's standalone
// @boilerplate/tooling/mcp-token.mjs (provision, rotate, check, bind, rebind). Every writer holds the config
// lease (core/config-lock.mjs) for the token's directory.
import fs from "node:fs";
import { randomBytes } from "node:crypto";
import { TOKEN_PATTERN } from "../config@mcp/localToken.mjs";

export function readValidToken(file) {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return null;
    if (!stat.isFile()) throw new Error("Refusing: " + file + " is not a regular file");
    if (stat.mode & 0o077) throw new Error("Refusing: " + file + " is readable beyond its owner (chmod 0600)");
    try {
        const value = JSON.parse(fs.readFileSync(file, "utf8"));
        return value && typeof value === "object" && TOKEN_PATTERN.test(value.token) ? value : null;
    } catch {
        return null;
    }
}

export function publishToken(file, extra = {}) {
    const temporary = file + "." + process.pid + ".tmp";
    const fd = fs.openSync(temporary, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
    try {
        const value = extra.token ? { ...extra } : { token: randomBytes(32).toString("hex"), created: new Date().toISOString(), ...extra };
        fs.writeFileSync(fd, JSON.stringify(value, null, 4) + "\n");
        fs.fsyncSync(fd);
    } finally {
        fs.closeSync(fd);
    }
    fs.renameSync(temporary, file);
}

// Bind an existing valid token file to a principal — the caller holds the
// config lease. Refuses an unbound→bound change only when already bound to a
// different id (rebinding is never automatic).
export function bindTokenFile(file, user_id) {
    const current = readValidToken(file);
    if (!current) return { outcome: "refused", reason: "no valid token file at " + file };
    if (typeof user_id !== "string" || user_id.trim() === "") return { outcome: "refused", reason: "bind needs the principal's user_id" };
    if (current.user_id === user_id) return { outcome: "already-bound", user_id };
    if (current.user_id) return { outcome: "refused", reason: "already bound to " + current.user_id + "; rebinding is not automatic" };
    publishToken(file, { ...current, user_id, bound: new Date().toISOString() });
    return { outcome: "bound", user_id };
}

// Move a binding the operator names on both sides — the caller holds the config
// lease and has checked that both ids are given. Only mcp-token.mjs's `rebind`
// calls this, so no boot path or `mcp-principal create` can reach it. It reads
// no database on purpose (the tool runs with the service stopped): whether the
// target account exists is the operator's check, `mcp-principal status`.
export function rebindTokenFile(file, from, to) {
    const current = readValidToken(file);
    if (!current) return { outcome: "refused", reason: "no valid token file at " + file };
    if (current.user_id === to) return { outcome: "already-bound", user_id: to };
    if (!current.user_id) return { outcome: "refused", reason: "the token is not bound to a principal; nothing to rebind (bind binds an unbound token)" };
    if (current.user_id !== from) return { outcome: "refused", reason: "bound to " + current.user_id + ", not the expected " + from };
    publishToken(file, { ...current, user_id: to, rebound_from: from, rebound: new Date().toISOString() });
    return { outcome: "rebound", user_id: to, rebound_from: from };
}
