// @DOC RPC handler for search and replace in a file - case-insensitive per-line regex replacement.
// The CLIENT-supplied regex is compiled and run in a short-lived node subprocess bounded by
// `timeout -s KILL`, so a catastrophic-backtracking pattern (ReDoS) is killed by the OS instead of
// freezing the shared event loop. (audit 2026-07-02 #014)
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const REPLACE_TIMEOUT_SECS = 10;
const MAX_SEARCH_LENGTH = 2000;
const MAX_REPLACE_LENGTH = 100000; // cap the replacement string so it cannot amplify output
const MAX_FILE_BYTES = 20 * 1024 * 1024; // 20 MB input cap
const MAX_OUTPUT_BYTES = 40 * 1024 * 1024; // 40 MB output cap — a small regex + huge replacement
                                           // could otherwise flood the MAIN process heap

// Subprocess body: read the file content from stdin, apply the case-insensitive, global, per-line
// regex (argv[1]=search, argv[2]=replace), write the result to stdout. Runs in its own process so
// exponential backtracking pins/kills that process, not the main thread.
const REPLACE_WORKER =
    "let d='';process.stdin.setEncoding('utf8');" +
    "process.stdin.on('data',c=>d+=c);" +
    "process.stdin.on('end',()=>{" +
    "const re=new RegExp(process.argv[1],'gi');" +
    "process.stdout.write(d.split('\\n').map(l=>l.replace(re,process.argv[2])).join('\\n'))" +
    "});";

function runReplaceIsolated(content, search, replace) {
    return new Promise((resolve) => {
        const child = spawn(
            "timeout",
            ["-s", "KILL", String(REPLACE_TIMEOUT_SECS), process.execPath, "-e", REPLACE_WORKER, search, replace],
            { stdio: ["pipe", "pipe", "pipe"] },
        );
        let out = "";
        let over = false;
        child.stdout.setEncoding("utf8");
        child.stdout.on("data", (d) => {
            if (over) return;
            out += d;
            // Cap the accumulated output and kill the worker — the transformed stream is buffered
            // in THIS process, so an amplifying replacement must not grow it without bound. (audit #014 review-fix)
            if (out.length > MAX_OUTPUT_BYTES) {
                over = true;
                out = "";
                try { child.kill("SIGKILL"); } catch { /* already gone */ }
            }
        });
        child.stderr.on("data", () => {});
        child.on("close", (code) => resolve({ code: over ? -2 : code, out }));
        child.on("error", () => resolve({ code: -1, out: "" }));
        child.stdin.end(content, "utf8");
    });
}

export default async function ({ root, file, search, replace }) {
    const error = (err) => {
        this.err(err);
        return { err };
    };

    if (!root) return error("replace - unknown workspace");
    if (typeof search !== "string" || search.length === 0) return error("replace - empty search");
    if (search.length > MAX_SEARCH_LENGTH) return error("replace - search pattern too long");
    if (typeof replace !== "string" || replace.length > MAX_REPLACE_LENGTH) return error("replace - invalid replacement");

    // Confine the target under root before any fs access. The write path is additionally
    // validatePath-confined by pad/write, but reject a "../"-escaping file here too. (audit #014/#008)
    const base = path.resolve(root);
    const fullpath = path.resolve(base, file || "");
    if (fullpath !== base && !fullpath.startsWith(base + path.sep)) return error("replace - file outside project");

    try {
        const stat = await fs.promises.stat(fullpath);
        if (!stat.isFile()) return error(`Not a file: ${file}`);
        if (stat.size > MAX_FILE_BYTES) return error("replace - file too large");

        const current = await fs.promises.readFile(fullpath, "utf8");

        // Run the client regex OUT OF PROCESS under a hard timeout — a catastrophic pattern is
        // killed by `timeout` instead of pinning the shared event loop. (audit #014)
        const { code, out } = await runReplaceIsolated(current, search, replace);
        if (code !== 0) return error("replace - pattern timed out or failed");

        const { err } = await this.write({ file: fullpath, content: out });
        if (err) return error(err);

        // Sync the open pad with the new content
        await this.store.Pads.serverSideEdit(fullpath);
    } catch (err) {
        đ(err);
        return error(`Error processing file ${file}`);
    }
    return { ok: true };
}
