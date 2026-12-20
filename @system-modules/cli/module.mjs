// @DOC CLI IPC server module with socket
import net from "net";
import { promises as fs } from "fs";
import path from "node:path";

import { fileURLToPath } from "url";
import { dirname } from "path";
const { cliSocketPath } = ß.UNIX_SOCKETS;

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export default async function () {
    const command = this.impose(this.run.command);
    // Throws on an over-long path (fit-or-fail: tests.sh, ready.sh and verify.sh find these sockets by name),
    // outside the createServer catch below, so the thread never runs without its CLI socket. The master
    // pre-flight refuses such an instance before any fork; this guards a process started another way.
    const socketPath = cliSocketPath(ß.RUNTIME.processes, ß.THREAD);
    try {
        await fs.unlink(socketPath);
    } catch {
        //
    }

    try {
        const server = net.createServer({ allowHalfOpen: true }, (connection) => {
            let buffer = "";
            let processed = false;

            async function tryProcess() {
                if (processed) return;
                let parsed;
                try {
                    parsed = JSON.parse(buffer);
                } catch {
                    return; // Incomplete data, wait for more chunks
                }
                processed = true;

                let args, cwd, stdin, user;
                let isV2 = false;
                if (Array.isArray(parsed)) {
                    // v1 format (bare array from old clients)
                    args = parsed;
                } else if (parsed && parsed.v === 2) {
                    isV2 = true;
                    args = parsed.args;
                    cwd = parsed.cwd;
                    stdin = parsed.stdin;
                    // The client's OS account (cli.mjs), the default operator name of --system.
                    user = typeof parsed.user === "string" ? parsed.user : undefined;
                } else {
                    connection.end("Error: unrecognized request format\n");
                    return;
                }

                try {
                    const { response, exitCode } = await command({ args, cwd, stdin, user });
                    if (isV2) {
                        connection.end(JSON.stringify({ output: response || "", exitCode: exitCode || 0 }));
                    } else {
                        if (response) connection.write(response + "\n");
                        connection.end();
                    }
                } catch (err) {
                    const errorMsg = "Error: " + (err.message || String(err));
                    if (isV2) {
                        connection.end(JSON.stringify({ output: errorMsg, exitCode: 1 }));
                    } else {
                        connection.end(errorMsg + "\n");
                    }
                }
            }

            connection.on("data", (chunk) => {
                buffer += String(chunk);
                tryProcess();
            });

            connection.on("end", () => {
                if (!processed) tryProcess();
            });

            connection.on("error", () => {
                // Client disconnected unexpectedly
            });
        });

        server.listen(socketPath, async () => {
            // Owner-only by code, not by ambient umask (issue #040): connecting to this
            // socket grants ß.eval — full unsandboxed Node RCE as codepad — so
            // its access control must not depend on an externally-set umask. Connect
            // requires WRITE on the socket, so 0o700 confines it to the owner.
            try { await fs.chmod(socketPath, 0o700); } catch (e) { this.err("cli socket chmod failed", e?.message || e); }
        });
    } catch (err) {
        this.error(`Error in createServer ${socketPath} ${err.message}`);
    }

    const targetPath = path.resolve(__dirname + "/cli.mjs");

    try {
        const symlinkPath = path.resolve(path.join(ß.RUNTIME.processes, "cli", `${ß.STARTER}.${ß.THREAD}`));
        // Remove existing symlink if present (idempotent)
        try {
            await fs.unlink(symlinkPath);
        } catch {
            // Doesn't exist yet
        }
        await fs.symlink(targetPath, symlinkPath);
        try {
            await fs.chmod(targetPath, 0o755);
        } catch {
            // Permission already set in git; chmod may fail if file is not owned by this user
        }
    } catch (err) {
        this.error(`Error creating symlink: ${err.message}`);
    }

    const cli = this.impose(ß.hooks.clicmd);
    const nfo = this.impose(ß.hooks.clinfo);

    return { cli, nfo };
}
