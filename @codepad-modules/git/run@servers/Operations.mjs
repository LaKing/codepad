// @DOC RPC handlers for git operations - getFileHistory returns commit log, getFileDiff retrieves file at specific commit
// Uses execFile with argument arrays (no shell) to prevent command injection
import { execFile } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

export async function getFileHistory(root, filePath) {
    const args = ["log", "--follow", "--pretty=format:%H|%an|%ad|%s", "--", filePath];
    this.ntc("git", args.join(" "));
    try {
        const { stdout } = await execFileAsync("git", args, { cwd: root });
        const array = stdout.split("\n").map((line) => {
            const [hash, author, date, message] = line.split("|");
            return { hash, author, date, message };
        });
        return array;
    } catch {
        return [];
    }
}

export async function getFileDiff(root, filePath, hash) {
    // Validate hash is a hex commit SHA, optionally with a SINGLE trailing "^" parent revspec —
    // the diff handler requests the parent as hash+"^", which the old hex-only guard rejected, so
    // the diff always compared against empty (whole file shown as added). (audit #018)
    // Return null (not "") on any failure so a git error / non-existent commit is DISTINGUISHABLE
    // from a genuinely empty file — callers (restore) must abort rather than wipe. (audit #013)
    if (!/^[0-9a-f]+\^?$/i.test(hash)) return null;
    const args = ["show", hash + ":" + filePath];
    this.ntc("git", args.join(" "));
    try {
        const { stdout } = await execFileAsync("git", args, { cwd: root });
        return stdout;
    } catch {
        return null;
    }
}

export default async function () {}
