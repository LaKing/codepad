// @DOC The CLI client delivers an output far over the 64 KiB pipe buffer byte-complete, to a slow pipe reader and to a file, and keeps the exit code.
// Regression: the client called process.exit right after process.stdout.write. On a pipe the write is asynchronous,
// so everything the pipe buffer could not hold was dropped and the cut report still exited 0.
import assert from "node:assert/strict";
import net from "node:net";
import { symlink, rm, open, readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
const { allocateShortRoot } = ß.UNIX_SOCKETS;

// Over 1 MiB, with multi-byte characters, so socket chunk boundaries also split UTF-8 sequences.
const TEXT = Array.from({ length: 40000 }, (_, i) => "line " + i + " – árvíztűrő\n").join("");
const EXPECTED = Buffer.from(TEXT + "\n");

export default async function () {
    // The client derives ipc-test.socket from its own location: the root must keep it within sun_path.
    const root = (await allocateShortRoot({ prefix: "cli-", sockets: [{ path: "ipc-test.socket" }], checkout: ß.CWD, consumer: "cli fixture" })).verify();
    // args[1] selects the response: an envelope with exit 0 or exit 1, or v1 plain text.
    const slowReaders = new Map();
    const server = net.createServer({ allowHalfOpen: true }, (socket) => {
        let buffer = "";
        socket.on("data", (chunk) => (buffer += String(chunk)));
        socket.on("end", () => {
            const mode = JSON.parse(buffer).args[1];
            slowReaders.get(mode)?.();
            socket.end(mode === "v1" ? TEXT : JSON.stringify({ output: TEXT, exitCode: mode === "fail" ? 1 : 0 }));
        });
    });

    // Each child has its own stdout pipe and a distinct request. Hold the
    // reader until the child exits or one second after its response starts.
    // A slow child startup must not consume any of that second.
    const throughPipe = (mode) =>
        new Promise((resolve, reject) => {
            const child = spawn(process.execPath, [root + "/fixture.test", "eval", mode], { timeout: 20000 });
            const chunks = [];
            let code;
            let reading = false;
            const read = () => {
                if (!reading) child.stdout.on("data", (chunk) => chunks.push(chunk));
                reading = true;
            };
            let timer;
            let failure;
            slowReaders.set(mode, () => {
                timer ??= setTimeout(read, 1000);
            });
            child.stdin.end();
            child.stderr.resume();
            child.once("error", (error) => {
                failure = error;
            });
            child.once("exit", (exitCode) => {
                code = exitCode;
                read();
            });
            child.once("close", () => {
                slowReaders.delete(mode);
                clearTimeout(timer);
                if (failure) reject(failure);
                else resolve({ code, output: Buffer.concat(chunks) });
            });
        });

    const intoFile = async (mode) => {
        const file = await open(root + "/stdout-" + mode + ".txt", "w");
        try {
            const code = await new Promise((resolve, reject) => {
                const child = spawn(process.execPath, [root + "/fixture.test", "eval", mode], { timeout: 20000, stdio: ["ignore", file.fd, "ignore"] });
                child.once("error", reject);
                child.once("exit", resolve);
            });
            return { code, output: await readFile(root + "/stdout-" + mode + ".txt") };
        } finally {
            await file.close();
        }
    };

    try {
        await symlink(fileURLToPath(new URL("../cli.mjs", import.meta.url)), root + "/fixture.test");
        await new Promise((resolve, reject) => {
            server.once("error", reject);
            server.listen(root + "/ipc-test.socket", resolve);
        });
        // Drain every client before reporting the first failure or closing the socket.
        const modes = Object.entries({ ok: 0, fail: 1, v1: 0 });
        const results = await Promise.allSettled(modes.map(([mode]) => throughPipe(mode)));
        for (const [index, [mode, exitCode]] of modes.entries()) {
            const result = results[index];
            if (result.status === "rejected") throw result.reason;
            const piped = result.value;
            assert.equal(piped.code, exitCode, mode + ": exit code through a pipe");
            assert.equal(piped.output.length, EXPECTED.length, mode + ": byte count through a slow pipe");
            assert.ok(piped.output.equals(EXPECTED), mode + ": bytes through a slow pipe");
        }
        const filed = await intoFile("ok");
        assert.equal(filed.code, 0, "exit code into a file");
        assert.ok(filed.output.equals(EXPECTED), "bytes into a file");
    } finally {
        await new Promise((resolve) => server.close(resolve));
        await rm(root, { recursive: true, force: true });
    }
}
