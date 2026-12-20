// @DOC RPC handler for filename search using find+grep - searches filenames with regex
// Excludes node_modules and .git directories; 30s timeout
// Uses spawn with argument arrays (no shell) to prevent command injection
import { spawn } from "node:child_process";

export default async function filename_search({ root, search }) {
    const options = {
        cwd: root,
        env: process.env,
        timeout: 30000,
    };

    this.ntc("[search] find | grep -iE", search);

    // No `-L`: do NOT follow symlinks, so an in-workspace symlink cannot enumerate filenames
    // outside the (server-derived) root. Consistent with content search's `-r`. (audit #008 review-fix)
    const find = spawn("find", [".", "-type", "f", "!", "-path", "*/node_modules/*", "!", "-path", "*/.git/*"], options);
    // "--" terminates option parsing so a leading-dash search term is a literal pattern,
    // not injected grep flags. (audit 2026-07-02 #019)
    const grep = spawn("grep", ["--ignore-case", "-E", "--", search], options);

    find.stdout.pipe(grep.stdin);
    find.stderr.on("data", () => {}); // find warnings (broken symlinks etc)

    let failures = [];
    const filenames = await new Promise((resolve) => {
        let buffer = "";
        grep.stdout.on("data", (data) => {
            buffer += data.toString();
        });

        grep.stderr.on("data", (data) => {
            const str = data.toString();
            failures.push(str);
            this.err(`stderr: ${str}`);
        });

        grep.on("close", (code, signal) => {
            if (signal) {
                this.err(`Filename search was killed by signal ${signal}`);
                failures.push(`Filename search was killed by signal ${signal}`);
                return resolve();
            }
            if (code === 1) {
                failures.push(`No filename matches`);
                return resolve();
            }
            if (code !== 0) {
                this.err(`Filename search failed with code ${code}`);
                failures.push(`Filename search failed with code ${code}`);
                return resolve();
            }
            return resolve(buffer.split("\n").filter(e => e).map((e) => e.replace(/^\.\//, "")));
        });
    });

    return { filenames: filenames || [], failures };
}
