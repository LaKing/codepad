// @DOC Records one login attempt in two sinks — a framework line (msg on success, ntc on failure) and a JSON line in userlog/logins/<YYYY-MM>.log — from allow-listed fields only; never receives a password; never throws
//
// The record is built from named fields (at, outcome, username, source|reason, ip, surface, thread);
// callers pass the claimed username and the outcome, never the submitted secret, and the username is
// sanitised (length-bounded, no control characters or whitespace) because on a failed attempt it is
// attacker-controlled. `at` is an ISO timestamp in BOTH sinks: the captured project.log carries none.
// File writes are fail-soft: one yellow line per directory per process, and the framework line already
// went out, so an unwritable userlog never blocks or reddens a login.
import fs from "node:fs/promises";
import path from "node:path";

const writeFailureReported = new Set();

export default async function logLogin({ outcome, username = null, source, reason, ip = null, surface, at, directory } = {}) {
    try {
        const safeName = this.fun.credentials.safeLogName;
        const record = {
            at: typeof at === "string" ? at : new Date().toISOString(),
            outcome: outcome === "success" ? "success" : "failure",
            username: username === null || username === undefined ? null : safeName(username),
            ip: typeof ip === "string" ? ip.slice(0, 64) : null,
            surface: surface === "socket" ? "socket" : "http",
            thread: ß.THREAD,
        };
        if (record.outcome === "success") record.source = String(source || "unknown").slice(0, 32);
        else record.reason = String(reason || "unknown").slice(0, 32);

        const line = "login " + record.outcome + " user=" + (record.username === null ? "-" : record.username) + (record.outcome === "success" ? " source=" + record.source : " reason=" + record.reason) + " ip=" + (record.ip || "-") + " surface=" + record.surface + " at=" + record.at;
        if (record.outcome === "success") this.msg(line);
        else this.ntc(line);

        const target = typeof directory === "string" ? directory : path.join(ß.CWD, "userlog", "logins");
        try {
            await fs.mkdir(target, { recursive: true, mode: 0o700 });
            await fs.appendFile(path.join(target, record.at.slice(0, 7) + ".log"), JSON.stringify(record) + "\n", { mode: 0o600 });
        } catch (error) {
            if (!writeFailureReported.has(target)) {
                writeFailureReported.add(target);
                this.ntc("login log write failed for " + target + " (" + (error.code || error.message) + "); attempts stay in project.log only");
            }
        }
        return record;
    } catch (error) {
        // Logging must never fail a login; the framework line is the only thing that can be lost here.
        try { this.ntc("login log record failed: " + (error.code || error.message)); } catch { /* nothing left to report to */ }
        return null;
    }
}
