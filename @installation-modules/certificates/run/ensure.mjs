// @DOC Coordinate certificate validation/generation across processes; return the checked TLS pair.
/* global ß */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import fs from "node:fs/promises";
import path from "node:path";

const execute = promisify(execFile);
const script = fileURLToPath(new URL("../ensure.sh", import.meta.url));

export async function checked(directory = ß.RUNTIME.cert) {
    const result = await execute("bash", [script, directory], { timeout: 25000 });
    if (result.stdout) process.stdout.write(result.stdout);
    const [key, cert] = await Promise.all([
        fs.readFile(path.join(directory, "localhost.key")),
        fs.readFile(path.join(directory, "localhost.crt")),
    ]);
    return { key, cert };
}

export default async function () {
    return checked();
}
