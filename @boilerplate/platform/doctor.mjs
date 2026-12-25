// @DOC Native local port selection and live evidence from the running proxy, kernel, launch log and verified TLS responses.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import { host } from "./index.mjs";

const address = "127.0.0.1";
const output = (line) => process.stdout.write(line + "\n");
const read = (file) => fs.readFileSync(file, "utf8");
const command = (file, args) => execFileSync(file, args, { timeout: 10000, encoding: "utf8" }).trim();

function available(port) {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.once("error", (error) => (error.code === "EADDRINUSE" ? resolve(false) : reject(error)));
        server.listen({ host: address, port, exclusive: true }, () => server.close(() => resolve(true)));
    });
}

export async function selectPort(probe = available) {
    for (const port of [8443, 18443, 28443, 38443]) if (await probe(port)) return port;
    throw new Error("Local HTTPS ports busy. Set SERVER_PORT to a free port.");
}

function listeners(threads, port) {
    const dir = "runtime/processes/owned";
    const pids = [];
    for (const file of fs.readdirSync(dir).filter((name) => /^\d+\.json$/.test(name))) {
        const { thread, pid, starttime } = JSON.parse(read(dir + "/" + file));
        const identity = host.processIdentity(pid);
        assert.ok(identity.state === "alive" && identity.starttime === starttime, "Unproven process for " + thread);
        threads.delete(thread);
        pids.push(pid);
    }
    assert.equal(threads.size, 0, "Missing registered threads " + [...threads].join(", "));
    const [pid, token] = read("runtime/processes/mongodb/darwin-owner").split(" ");
    assert.equal(host.processIdentity(Number(pid)).starttime, Number(token), "MongoDB identity changed");
    const rows = command("/usr/sbin/lsof", ["-nP", "-a", "-p", [...pids, pid].join(","), "-iTCP", "-sTCP:LISTEN", "-Fpn"]);
    const found = [];
    let owner;
    for (const line of rows.split("\n")) {
        if (line.startsWith("p")) owner = line.slice(1);
        if (!line.startsWith("n")) continue;
        assert.notEqual(owner, pid, "Project MongoDB must not listen on TCP");
        assert.match(line, /^n(127\.0\.0\.1|\[::1\]):\d+$/, "Non-loopback TCP listener " + line.slice(1));
        found.push(line.slice(1));
    }
    assert.ok(found.includes(address + ":" + port), "Missing proxy listener");
    return found.sort();
}

function request(hostname, port) {
    return new Promise((resolve, reject) => {
        const options = { host: address, servername: hostname, headers: { Host: hostname + ":" + port }, port, ca: read("runtime/cert/localhost.crt"), rejectUnauthorized: true };
        const req = https.get(options, (response) => {
            response.resume();
            response.on("end", () => resolve({ status: response.statusCode, location: response.headers.location }));
            response.on("error", reject);
        });
        req.setTimeout(10000, () => req.destroy(new Error("Local HTTPS timeout")));
        req.on("error", reject);
    });
}

function timing(starter, required) {
    const run = fs.realpathSync("runtime/log/current");
    const started = Date.parse(JSON.parse(read(run + "/startup.json")).started);
    const times = {};
    for (const thread of required) {
        const dir = run + "/threads/" + starter + "." + thread;
        const attempts = fs.readdirSync(dir).filter((name) => /^\d+$/.test(name));
        assert.deepEqual(attempts, ["001"], "Unexpected restart of " + thread);
        const events = read(dir + "/001/boot-phases.log").trim().split("\n").map((row) => JSON.parse(row));
        const ready = events.find((event) => event.kind === "ready-send");
        const ms = Date.parse(ready?.when) - started;
        assert.ok(Number.isFinite(ms) && ms >= 0, "No readiness time for " + thread);
        times[thread] = ms;
    }
    return { started: new Date(started).toISOString(), readyMs: Math.max(...Object.values(times)), threadMs: times };
}

async function live() {
    const info = command("bash", ["@boilerplate/tooling/cli.sh", "@proxy", "eval", "JSON.stringify([ß.HOSTNAME, ß.PUBLIC_PORT, ß.STARTER, ß.FRAMEWORK_VERSION, ß.APP_VERSION])"]);
    const [hostname, port, starter, framework, application] = JSON.parse(info.split("\n")[0]);
    assert.match(hostname, /^[a-z0-9.-]+\.localhost$/);
    const required = read("runtime/processes/threads.list").trim().split("\n").map((s) => s.split("\t")).filter(([, mode]) => ["essential", "service"].includes(mode)).map(([name]) => name);
    assert.ok(required.includes("proxy") && required.includes("login") && required.includes("admin"));
    const addresses = listeners(new Set(required), port);
    const login = await request("login." + hostname, port);
    assert.equal(login.status, 200);
    const admin = await request("admin." + hostname, port);
    assert.equal(admin.status, 307);
    assert.equal(new URL(admin.location).origin, new URL("https://login." + hostname + ":" + port).origin);
    const report = { macOS: command("/usr/bin/sw_vers", ["-productVersion"]), arch: os.arch(), node: process.version, starter, framework, application,
        ...timing(starter, required), required: required.length, listeners: addresses, login: login.status, admin: admin.status };
    output(JSON.stringify(report, null, 2));
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url))) {
    assert.equal(process.platform, "darwin");
    if (process.argv[2] === "--port") output(await selectPort());
    else if (process.argv[2] === "--live") await live();
    else throw new Error("Usage: doctor.mjs --port|--live");
}
