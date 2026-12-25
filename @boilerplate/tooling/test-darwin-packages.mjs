// @DOC Verify the supplemental locks. Only --fetch downloads packages. No native binary is executed.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { list } from "./dependencies.mjs";
import { installNativePackages, nativePackages } from "../platform/darwin-packages.mjs";

const { backend, frontend } = list(process.cwd());
for (const arch of ["arm64", "x64"]) {
    let count = 0;
    for (const target of [...backend, ...(frontend ? [frontend] : [])]) {
        const lock = JSON.parse(fs.readFileSync(path.join(target.directory, "package-lock.json"), "utf8"));
        const entries = nativePackages(lock, arch);
        count += Object.keys(entries).length;
        if (!Object.keys(entries).length || !process.argv.includes("--fetch")) continue;
        const scratch = fs.mkdtempSync("runtime/temporary/darwin-test-");
        try {
            await installNativePackages(process.cwd(), scratch, lock, (args, cwd) => {
                const child = spawnSync("npm", [...args, "--os=darwin", "--cpu=" + arch, "--fetch-retries=1"], { cwd, encoding: "utf8", timeout: 90000 });
                return { ok: child.status === 0, stderr: child.stderr || String(child.error) };
            }, arch);
        } finally {
            fs.rmSync(scratch, { recursive: true, force: true });
        }
    }
    process.stdout.write(arch + " supplemental packages: " + count + "\n");
}
assert.throws(() => nativePackages({ packages: { "": { optionalDependencies: { "unknown-darwin-arm64": "0.0.0" } } } }, "arm64"), /Missing Darwin pin/);
