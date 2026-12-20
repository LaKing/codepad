// @DOC RPC handler for content search using grep - searches file contents with regex, excludes common dirs
// Uses timeout (10s) to prevent long-running searches; returns matching lines with context
import { spawn } from "child_process";

export default async function contentsearch({ root, search }) {
    const options = {
        cwd: root,
        env: process.env,
        timeout: 11000,
    };

    const grep_arguments = [
        "10s",
        "/bin/grep",
        "--exclude-dir=.git",
        "--exclude-dir=log",
        "--exclude-dir=boilerplate.log",
        "--exclude-dir=node_modules",
        "--exclude-dir=var",
        "--exclude-dir=cert",
        "--exclude-dir=build",
        "--exclude-dir=index",
        "--exclude-dir=uploads",
        "--exclude=README.md",
        "--ignore-case",
        // -r (not -R) recurses without following symlinks, so an in-workspace symlink
        // cannot make grep read content outside the (now server-derived) root. (audit #008)
        "-InrwF",
        // "--" terminates option parsing so a search term beginning with "-" is treated
        // as the literal pattern, not as grep flags (argument injection). (audit #019)
        "--",
        search,
    ];

    ß.ntc("[search] timeout", grep_arguments.join(" "));
    let failures = [];

    const contents = await new Promise((resolve, reject) => {
        const x = spawn("timeout", grep_arguments, options);

        let buffer = "";

        x.stdout.on("data", (data) => {
            const str = data.toString();
            buffer += str;
        });

        x.stderr.on("data", (data) => {
            const str = data.toString();
            this.err(`stderr: ${str}`);
            failures.push(str);
        });

        x.on("close", (code, signal) => {
            if (signal) {
                this.err(`Content search was killed by signal ${signal}`);
                failures.push(`Content search was killed by signal ${signal}`);
                return resolve();
            }
            if (code === 1) {
                failures.push(`No content matches`);
                return resolve();
            } else if (code !== 0) {
                this.err(`Closed search with code: ${code}`);
                failures.push(`Closed search with code: ${code}`);
                resolve();
            } else {
                resolve(buffer.split("\n"));
            }
        });

        x.on("error", (err) => {
            failures.push(`Error occurred during search.`);
            đ(err);
            resolve();
        });
    });

    return { contents: (contents || []).filter(e => e.length > 0), failures };
}
