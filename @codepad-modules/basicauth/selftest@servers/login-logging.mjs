// @DOC Regression: run/logLogin writes one distinguishable record per attempt to both sinks with user, ip and ISO time, never the password, with sanitized usernames and fail-soft file writes.
// Safe on a live thread: the file sink is a randomized mkdtemp directory, the framework loggers are spies.
/* global ß */
import fs from "node:fs/promises";
import path from "node:path";
import sha512Hex, * as helpers from "../fun/credentials.mjs";
import logLogin from "../run@servers/logLogin.mjs";

function assert(condition, message) {
    if (!condition) throw new Error("login-logging: " + message);
}

function context() {
    const credentials = (...args) => sha512Hex(...args);
    Object.assign(credentials, helpers);
    const msg = [], ntc = [];
    return { fun: { credentials }, msg: (...a) => msg.push(a.join(" ")), ntc: (...a) => ntc.push(a.join(" ")), lines: { msg, ntc } };
}

export default async function () {
    await fs.mkdir(ß.RUNTIME.temporary, { recursive: true });
    const base = await fs.mkdtemp(path.join(ß.RUNTIME.temporary, "cp-login-log-"));
    try {
        const directory = path.join(base, "logins");
        const ctx = context();
        const secret = "hunter2:with:colons";
        const at = "2026-09-14T17:00:00.000Z";

        const success = await logLogin.call(ctx, { outcome: "success", username: "alice", source: "userdir", ip: "203.0.113.9", surface: "http", at, directory });
        const failure = await logLogin.call(ctx, { outcome: "failure", username: "alice", reason: "bad-password", ip: "203.0.113.9", surface: "http", at, directory });
        const august = "2026-08-31T23:59:59.000Z";
        const socketFailure = await logLogin.call(ctx, { outcome: "failure", username: null, reason: "no-session", ip: "198.51.100.7", surface: "socket", at: august, directory });

        assert(success.outcome === "success" && failure.outcome === "failure", "outcomesDistinguishable");
        assert(success.username === "alice" && success.at === at && success.ip === "203.0.113.9" && success.source === "userdir", "successRecordFields " + JSON.stringify(success));
        assert(failure.reason === "bad-password" && failure.source === undefined, "failureRecordFields " + JSON.stringify(failure));
        assert(socketFailure.username === null && socketFailure.surface === "socket" && socketFailure.at === august, "socketFailureFields " + JSON.stringify(socketFailure));
        const unpinned = await logLogin.call(ctx, { outcome: "failure", username: null, reason: "no-session", ip: "198.51.100.7", surface: "socket", directory: path.join(base, "unpinned") });
        assert(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(unpinned.at) && Math.abs(Date.parse(unpinned.at) - Date.now()) < 60000, "defaultTimeIsIsoNow " + unpinned.at);
        assert(success.thread === ß.THREAD, "recordNamesThread");

        // framework sink: success is green (msg), failure is yellow (ntc), both carry user and time
        assert(ctx.lines.msg.length === 1 && ctx.lines.ntc.length === 3, "oneLinePerAttemptOnTheRightLogger " + JSON.stringify(ctx.lines));
        assert(/^login success user=alice source=userdir ip=203\.0\.113\.9 surface=http at=2026-09-14T17:00:00\.000Z$/.test(ctx.lines.msg[0]), "successLine " + ctx.lines.msg[0]);
        assert(/^login failure user=alice reason=bad-password ip=203\.0\.113\.9 surface=http at=/.test(ctx.lines.ntc[0]), "failureLine " + ctx.lines.ntc[0]);
        assert(/^login failure user=- reason=no-session ip=198\.51\.100\.7 surface=socket at=/.test(ctx.lines.ntc[1]), "socketFailureLine " + ctx.lines.ntc[1]);

        // file sink: one JSON line per attempt, monthly file, 0600
        const file = path.join(directory, "2026-09.log");
        const content = await fs.readFile(file, "utf8");
        const lines = content.trim().split("\n").map((line) => JSON.parse(line));
        assert(lines.length === 2 && lines[0].outcome === "success" && lines[1].outcome === "failure", "fileHasBothSeptemberRecords " + content);
        const augustLines = (await fs.readFile(path.join(directory, "2026-08.log"), "utf8")).trim().split("\n");
        assert(augustLines.length === 1 && JSON.parse(augustLines[0]).reason === "no-session", "monthlyFilesSplitByRecordTime");
        assert(((await fs.stat(file)).mode & 0o777) === 0o600, "logFileIs0600");
        const everything = content + (await fs.readdir(directory)).join(" ") + ctx.lines.msg.join("\n") + ctx.lines.ntc.join("\n");
        assert(!everything.includes(secret) && !everything.includes("hunter2"), "noPasswordAnywhere");
        // the record shape is allow-listed: a stray field can never be written
        const stray = await logLogin.call(ctx, { outcome: "failure", username: "eve", reason: "bad-password", password: secret, extra: secret, directory });
        assert(!("password" in stray) && !("extra" in stray) && !(await fs.readFile(file, "utf8")).includes(secret), "strayFieldsDropped");

        // sanitisation: a newline in the username produces no extra line; over-long names are cut
        await logLogin.call(ctx, { outcome: "failure", username: "evil\ninjected", reason: "unknown-user", directory });
        const long = "x".repeat(200);
        const truncated = await logLogin.call(ctx, { outcome: "failure", username: long, reason: "unknown-user", directory });
        const all = (await fs.readFile(path.join(directory, new Date().toISOString().slice(0, 7) + ".log"), "utf8")).split("\n").filter(Boolean);
        assert(all.every((line) => JSON.parse(line)), "everyLineIsOneJsonObject");
        assert(!all.some((line) => line.includes("evil\ninjected")) && all.some((line) => JSON.parse(line).username === "evil?injected"), "newlineNeutralised");
        assert(truncated.username.length === 64, "usernameTruncatedTo64");

        // fail-soft: unwritable directory → one ntc, no throw, framework line still written
        const blocked = path.join(base, "blocked");
        await fs.writeFile(blocked, "not a directory");
        const before = ctx.lines.ntc.length;
        const r1 = await logLogin.call(ctx, { outcome: "success", username: "alice", source: "ip", directory: path.join(blocked, "logins") });
        const r2 = await logLogin.call(ctx, { outcome: "success", username: "alice", source: "ip", directory: path.join(blocked, "logins") });
        assert(r1 && r2 && r1.outcome === "success", "unwritableSinkDoesNotThrow");
        assert(ctx.lines.ntc.length === before + 1 && /login log write failed/.test(ctx.lines.ntc[before]), "exactlyOneWriteFailureNotice " + JSON.stringify(ctx.lines.ntc.slice(before)));
        assert(ctx.lines.msg.filter((line) => /source=ip/.test(line)).length === 2, "frameworkLineStillWritten");

        // a broken context (no helpers) still never throws
        const r3 = await logLogin.call({ msg() {}, ntc() {} }, { outcome: "success", username: "alice", directory });
        assert(r3 === null, "brokenContextReturnsNull");
    } finally {
        await fs.rm(base, { recursive: true, force: true });
    }
}
