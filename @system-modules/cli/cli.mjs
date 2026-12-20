#!/usr/bin/env node
// @DOC IPC client for CLI commands to threads
// @standalone-core-import runs as runtime/processes/cli/<starter>.<thread>, a client process outside every framework thread, so no ß exists here.

import net from "node:net";
import os from "node:os";
import path from "node:path";
import parseEvalFlags from "./fun/parseEvalFlags.mjs";
import { assertSocketPath } from "../../@boilerplate/core/unix-sockets.mjs";

// Resolve the symlink directory to get the absolute socket path
// process.argv[1] is the symlink (e.g. runtime/processes/cli/D250.worker), which may be relative.
// The socket lives next to the symlink, NOT next to the real cli.mjs target.
const exePath = path.resolve(process.argv[1]);
const THREAD = path.basename(exePath).split(".").pop();
const args = process.argv.slice(2);

// Read stdin for `eval -` / `exec -`. The `-` follows the optional context flag
// (`eval --system -`, `exec --user <email> -`), so the same flag parser the
// server-side hooks use decides where it sits — the two sides must agree, or the
// literal "-" is sent as the code.
let stdin;
const verb = args[0] === "eval" || args[0] === "exec";
if (verb && parseEvalFlags(args.slice(1)).rest[0] === "-") {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    stdin = Buffer.concat(chunks).toString();
}

const socketDir = path.dirname(exePath);
const socketPath = path.join(socketDir, "ipc-" + THREAD + ".socket");
// Reached through a longer alias of the project, the path can exceed sun_path even though the server's fits.
try {
    assertSocketPath(socketPath, { consumer: "cli" });
} catch (err) {
    console.error(err.message);
    process.exit(1);
}

const envelope = { v: 2, args, cwd: process.cwd() };
if (stdin !== undefined) envelope.stdin = stdin;
// The invoking OS account: the default operator name of `eval|exec --system` (the server's resolveEvalContext).
// Informational, not authentication: the socket is owner-only, so whoever connects already is that owner.
try {
    envelope.user = os.userInfo().username;
} catch {
    // no passwd entry for this uid: --system then needs --principal <name>
}

const client = net.createConnection(socketPath, () => {
    client.end(Buffer.from(JSON.stringify(envelope)));
});

// Exit only after stdout has taken the whole text. On a pipe (`| sed`, ssh) the write is asynchronous:
// what the kernel buffer (64 KiB) cannot hold stays queued, and an immediate process.exit drops it while
// the exit code still says success. A reader that went away (EPIPE, `| head`) gets nothing more; the code stays.
function finish(text, exitCode) {
    if (!text) process.exit(exitCode);
    process.stdout.on("error", () => process.exit(exitCode));
    process.stdout.write(text, () => process.exit(exitCode));
}

// Buffer full response before processing. The decoder keeps a multi-byte character that a chunk boundary splits.
let buffer = "";
client.setEncoding("utf8");

client.on("data", (chunk) => {
    buffer += chunk;
});

client.on("end", () => {
    if (!buffer.trim()) {
        console.error("CLI transport closed without a response");
        process.exit(1);
    }
    let response;
    try {
        response = JSON.parse(buffer);
    } catch {
        // not JSON: handled below as text
    }
    // Non-envelope response (v1 server fallback): plain text, which may also parse as a bare JSON value.
    if (response === null || typeof response !== "object") return finish(buffer + "\n", 0);
    finish(response.output ? response.output + "\n" : "", response.exitCode || 0);
});

client.on("error", (err) => {
    console.error(err.message);
    process.exit(1);
});
