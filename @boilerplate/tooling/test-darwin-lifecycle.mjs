// @DOC Exercise two complete native launches and an interrupted boot of a stopped, prepared development checkout.
// Signals only the child started by this run, after checking its kernel start time. Never signal an unknown daemon.
import assert from "node:assert/strict";
import { execFile, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { host } from "../platform/index.mjs";
import { applicationRunning } from "./dependencies.mjs";

const run = promisify(execFile);
const cwd = process.cwd();
const processes = path.resolve("runtime/processes");
const launcher = "@boilerplate/platform/macos.sh";
const output = (line) => process.stdout.write(line + "\n");
const alive = (pid, token) => {
    const identity = host.processIdentity(pid);
    return identity.state === "alive" && identity.starttime === token;
};
const members = (pid) => {
    const probe = path.resolve(fs.realpathSync("@boilerplate"), "../runtime/platform/darwin-identity");
    const result = spawnSync(probe, [String(pid), "group"], { encoding: "utf8", timeout: 2000 });
    assert.equal(result.status, 0, "Process group inspection failed");
    return result.stdout.trim().split(/\s+/).map(Number);
};

let cancelled = false;
const cancel = () => { cancelled = true; };

async function cycle(mode) {
    assert.equal(applicationRunning(cwd), false, "Stop this checkout before the lifecycle test");
    const started = Date.now();
    const child = spawn("/bin/bash", [launcher, "start"], { detached: true, stdio: ["ignore", "pipe", "pipe"] });
    const exit = once(child, "exit");
    const token = host.processIdentity(child.pid).starttime;
    let log = "";
    const append = (data) => { log = (log + data).slice(-200000); };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    const signal = (name) => {
        assert.ok(token && alive(child.pid, token), "Cannot prove launcher identity");
        assert.ok(child.kill(name), "Cannot signal the launcher");
    };
    try {
        while (!log.includes("Project MongoDB READY pid ")) {
            assert.equal(cancelled, false, "Cancelled");
            assert.ok(Date.now() - started < 90000 && child.exitCode === null && child.signalCode === null, "Launch failed, inspect runtime/log/current");
            await delay(50);
        }
        const record = fs.readFileSync(path.join(processes, "mongodb/darwin-owner"), "utf8").split(" ");
        const [pid, mongoToken] = record.slice(0, 2).map(Number);
        assert.ok(alive(pid, mongoToken) && log.includes("READY pid " + pid + " socket "));
        assert.ok(members(child.pid).includes(child.pid) && !members(child.pid).includes(pid), "Terminal signals must not reach MongoDB before shutdown");
        if (mode !== "interrupt") {
            const ready = await run("bash", ["@boilerplate/tooling/ready.sh", "--wait", "180"], { timeout: 210000 });
            assert.match(ready.stdout, /verdict:\s+READY/);
            const summary = ready.stdout.split("\n").find((line) => line.includes("proved READY"));
            output(mode + " " + summary?.trim() + " after " + (Date.now() - started) + " ms including checks");
            if (mode === "first") {
                const duplicate = spawnSync("/bin/bash", [launcher, "start"], { encoding: "utf8", timeout: 20000 });
                assert.equal(duplicate.status, 1);
                assert.match(duplicate.stdout + duplicate.stderr, /Application already running/);
                assert.ok(alive(pid, mongoToken), "Duplicate disturbed the original daemon");
            }
        }
        signal(mode === "restart" ? "SIGINT" : "SIGTERM");
        const [status] = await exit;
        assert.equal(status, mode === "restart" ? 130 : 143, mode + " launcher exited " + status + ". Inspect runtime/log/current/project.log for shutdown diagnostics.");
        assert.equal(host.processIdentity(pid).state, "dead", "MongoDB termination unconfirmed");
        assert.equal(fs.existsSync(path.join(processes, "mongodb/mongod.sock")), false);
        assert.deepEqual(fs.readdirSync(path.join(processes, "owned")).filter((name) => name.endsWith(".json")), []);
        assert.equal(applicationRunning(cwd), false);
        output(mode + " stopped cleanly");
    } finally {
        if (child.exitCode === null && child.signalCode === null && token && alive(child.pid, token)) {
            child.kill("SIGTERM");
            await exit;
        }
    }
}

assert.equal(process.platform, "darwin");
assert.equal(process.env.NODE_ENV, "development");
assert.ok(fs.existsSync("@installation-modules/mongodb/runtime.sh"), "This test needs a project database");
process.on("SIGINT", cancel);
process.on("SIGTERM", cancel);
for (const mode of ["first", "interrupt", "restart"]) {
    if (cancelled) throw new Error("Lifecycle test cancelled");
    await cycle(mode);
}
output("Native lifecycle checks passed");
