// @DOC Keep the full Linux deployment suite opt-in on a new local Mac. Never overwrite an existing runner policy.
import fs from "node:fs";
import path from "node:path";

export function prepareRunner(root) {
    const dir = path.join(root, "config");
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!fs.lstatSync(dir).isDirectory()) throw new Error("Expected a private config directory");
    const file = path.join(dir, "selftest-runner.json");
    const settings = { concurrency: 3, lanes: 2, boot: false, testDeadlineMs: 180000 };
    try {
        fs.writeFileSync(file, JSON.stringify(settings, null, 4) + "\n", { flag: "wx", mode: 0o600 });
        process.stdout.write("Local development: full boot selftests disabled in " + file + "\n");
    } catch (err) {
        if (err.code !== "EEXIST" || !fs.lstatSync(file).isFile()) throw err;
    }
}
