// @DOC The CLI client reads stdin for `eval --system -` and `exec --user <email> -`, not only for a bare `eval -`.
// Regression: the client once checked `args[1] === "-"`, so a context flag pushed the `-` out of
// position, stdin was never read and the literal "-" went to the thread as the code
// (`return -` → "Unexpected token '}'").
import assert from "node:assert/strict";
import net from "node:net";
import { symlink, rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
const { allocateShortRoot } = ß.UNIX_SOCKETS;

const CODE = "const a = 1;\nreturn { a };\n";

export default async function () {
    // The client derives ipc-test.socket from its own location: the root must keep it within sun_path.
    const root = (await allocateShortRoot({ prefix: "cli-", sockets: [{ path: "ipc-test.socket" }], checkout: ß.CWD, consumer: "cli fixture" })).verify();
    const envelopes = [];
    const server = net.createServer({ allowHalfOpen: true }, (socket) => {
        let buffer = "";
        socket.on("data", (chunk) => {
            buffer += String(chunk);
        });
        socket.on("end", () => {
            envelopes.push(JSON.parse(buffer));
            socket.end(JSON.stringify({ output: "ok", exitCode: 0 }));
        });
    });
    try {
        await symlink(fileURLToPath(new URL("../cli.mjs", import.meta.url)), root + "/fixture.test");
        await new Promise((resolve, reject) => {
            server.once("error", reject);
            server.listen(root + "/ipc-test.socket", resolve);
        });

        const run = async (args) => {
            const exitCode = await new Promise((resolve, reject) => {
                const child = spawn(process.execPath, [root + "/fixture.test", ...args], { timeout: 5000 });
                let failure;
                child.stdout.resume();
                child.stderr.resume();
                child.once("error", (error) => {
                    failure = error;
                });
                child.once("close", (code) => (failure ? reject(failure) : resolve(code)));
                child.stdin.end(CODE);
            });
            assert.equal(exitCode, 0, "client must exit 0 for " + args.join(" "));
        };

        // Each child has its own stdin. Match replies to the exact arguments
        // after every child has finished, regardless of connection order.
        const cases = [
            ["eval", "--system", "-"],
            ["exec", "--user", "someone@example.invalid", "-"],
            ["eval", "-"],
            ["eval", "--system", "return 1"],
        ];
        const results = await Promise.allSettled(cases.map(run));
        for (const result of results) if (result.status === "rejected") throw result.reason;
        assert.equal(envelopes.length, cases.length);
        for (const args of cases) {
            const replies = envelopes.filter((message) => JSON.stringify(message.args) === JSON.stringify(args));
            assert.equal(replies.length, 1, "one request for " + args.join(" "));
            const [message] = replies;
            assert.deepEqual(message.args, args);
            if (args.at(-1) === "-") assert.equal(message.stdin, CODE, args.join(" ") + " must carry stdin");
            else assert.equal(message.stdin, undefined, "inline code must not read stdin even when some is offered");
        }
    } finally {
        await new Promise((resolve) => server.close(resolve));
        await rm(root, { recursive: true, force: true });
    }
}
