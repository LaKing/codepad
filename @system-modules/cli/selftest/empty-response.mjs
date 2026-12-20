// @DOC A real CLI client must fail when the peer closes without acknowledging the command.
import assert from "node:assert/strict";
import net from "node:net";
import { symlink, rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
const { allocateShortRoot } = ß.UNIX_SOCKETS;
export default async function () {
    // The client derives ipc-test.socket from its own location: the root must keep it within sun_path.
    const root = (await allocateShortRoot({ prefix: "cli-", sockets: [{ path: "ipc-test.socket" }], checkout: ß.CWD, consumer: "cli fixture" })).verify();
    const server = net.createServer({ allowHalfOpen: true }, socket => { socket.resume(); socket.on("end", () => socket.end()); });
    try {
        await symlink(fileURLToPath(new URL("../cli.mjs", import.meta.url)), root + "/fixture.test");
        await new Promise((resolve, reject) => { server.once("error", reject); server.listen(root + "/ipc-test.socket", resolve); });
        const result = await new Promise((resolve, reject) => {
            const child = spawn(process.execPath, [root + "/fixture.test", "eval", "true"], { timeout: 5000 });
            child.stdout.resume(); child.stderr.resume(); child.once("error", reject); child.once("exit", resolve);
        });
        assert.equal(result, 1);
    } finally { await new Promise(resolve => server.close(resolve)); await rm(root, { recursive: true, force: true }); }
}
