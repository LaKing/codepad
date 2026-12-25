// @DOC Prove Darwin listener ownership and stale socket refusal with a disposable child. No database or application is started.
import assert from "node:assert/strict";
import { allocateShortRoot } from "../core/unix-sockets.mjs";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

assert.equal(process.platform, "darwin");
const placement = await allocateShortRoot({ checkout: process.cwd(), prefix: "peer-", sockets: [{ path: "test.sock" }] });
const dir = placement.verify();
const socket = path.join(dir, "test.sock");
const record = path.join(dir, "darwin-owner");
const open = `
    const net = require("node:net");
    const server = net.createServer((connection) => connection.end());
    server.listen(process.argv[1], () => process.stdout.write("ready"));
    process.stdin.resume();
    process.stdin.on("end", () => process.exit(0));
    setTimeout(() => process.exit(2), 20000);
`;
const child = spawn(process.execPath, ["-e", open, socket], { stdio: ["pipe", "pipe", "inherit"] });
const exit = once(child, "exit");
const check = (script, status = 0) => {
    const prelude = "set -eu; source @installation-modules/mongodb/darwin.sh; mongodb_darwin_load; ";
    const result = spawnSync("bash", ["-c", prelude + script, "_", socket, String(child.pid)], { encoding: "utf8", timeout: 5000 });
    assert.equal(result.status, status, script + ": " + result.stderr);
};
try {
    await Promise.race([once(child.stdout, "data"), exit.then(() => assert.fail("listener did not start"))]);
    check('mongodb_darwin_stale "$1"', 1);
    check('mongodb_darwin_record "$1" "$2" 1', 1);
    check('mongodb_darwin_record "$1" "$2" "$(bp_host_starttime "$2")"');
    check('mongodb_darwin_stale "$1"', 1);
    const saved = fs.readFileSync(record, "utf8");
    child.stdin.end();
    assert.equal((await exit)[0], 0);
    assert.ok(fs.lstatSync(socket).isSocket());
    check('mongodb_darwin_stale "$1"');
    check('bp_host_alive() { return 2; }; mongodb_darwin_stale "$1"', 1);
    fs.writeFileSync(record, saved.trim() + "1\n");
    check('mongodb_darwin_stale "$1"', 1);
    fs.writeFileSync(record, saved);
    fs.renameSync(socket, socket + ".old");
    fs.symlinkSync(socket + ".old", socket);
    check('mongodb_darwin_stale "$1"', 1);
    process.stdout.write("Native socket ownership checks passed\n");
} finally {
    child.stdin.end();
    await exit;
    await placement.cleanup();
}
