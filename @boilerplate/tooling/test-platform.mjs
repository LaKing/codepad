// @DOC Offline contract checks. On Darwin build the helper first so the real host probe is also exercised.
import assert from "node:assert/strict";
import { host, platformFor } from "../platform/index.mjs";
import { processIdentity, readStartTime } from "../core/process-registry.mjs";
import { assertSocketPath, SocketPathError, SUN_PATH_MAX } from "../core/unix-sockets.mjs";

assert.equal(host, platformFor(process.platform));
assert.equal(platformFor("linux").defaultListenerHost, "0.0.0.0");
assert.equal(platformFor("darwin").defaultListenerHost, "127.0.0.1");
assert.throws(() => platformFor("unsupported"), /Unsupported/);
assert.equal(SUN_PATH_MAX, host.socketBytes);
for (const [name, limit] of [["linux", 107], ["darwin", 103]]) {
    assert.equal(platformFor(name).socketBytes, limit);
    const exact = "á".repeat((limit - 1) / 2) + "a";
    assert.doesNotThrow(() => assertSocketPath(exact, { limit }));
    assert.throws(() => assertSocketPath(exact + "x", { limit }), SocketPathError);
}

const { decodeIdentity } = platformFor("darwin");
assert.deepEqual(decodeIdentity({ status: 0, stdout: "1700000000123456\n" }), { state: "alive", starttime: 1700000000123456 });
assert.equal(decodeIdentity({ status: 3 }).state, "dead");
for (const result of [{ error: { code: "ENOENT" } }, { status: 2 }, { status: null }, { status: 0, stdout: "1.5\n" }, { status: 0, stdout: "9007199254740992\n" }]) {
    assert.equal(decodeIdentity(result).state, "unknown");
}
assert.equal(processIdentity(0).state, "unknown");
assert.equal(processIdentity(process.pid).state, "alive");
assert.equal(processIdentity(process.pid).starttime, readStartTime(process.pid));
assert.equal(processIdentity(2147483647).state, "dead");
assert.equal(processIdentity(7, { read: () => { throw Object.assign(new Error(), { code: "EACCES" }); } }).state, "unknown");
assert.deepEqual(processIdentity(7, { read: () => "7 (a b) c) S " + "1 ".repeat(18) + "42" }), { state: "alive", starttime: 42 });
const env = {};
const config = {};
platformFor("darwin").configureDevelopment(config, env);
assert.deepEqual(env, { SERVER_HOST: "127.0.0.1", SERVER_PORT: "8443" });
assert.equal(config.SERVER_HOST, env.SERVER_HOST);
env.SERVER_PORT = "9443";
platformFor("darwin").configureDevelopment(config, env);
assert.equal(env.SERVER_PORT, "9443");
assert.equal(platformFor("linux").configureDevelopment, undefined);
process.stdout.write("Platform contracts passed on " + process.platform + "\n");
