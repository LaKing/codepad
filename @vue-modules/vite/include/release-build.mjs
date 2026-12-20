// @DOC Finds and verifies a prebuilt frontend before the builder swaps it into the live index.
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { reuseDecision } from "./build-output.mjs";

// The receipt hash locates the upload. Only the per-language fingerprint and output digest authorize reuse.
export async function releaseBuilds(root) {
    const releases = path.join(root, "releases");
    for (const name of ["activation-pending.json", "current-receipt.json"]) {
        try {
            const bytes = await fs.readFile(path.join(releases, name));
            const { frontend } = JSON.parse(bytes);
            if (!frontend) return null;
            return { frontend, directory: path.join(releases, createHash("sha256").update(bytes).digest("hex"), "frontend") };
        } catch (error) {
            if (error.code !== "ENOENT") return null;
        }
    }
    return null;
}

export async function prepareReleaseBuild({ release, key, fingerprint, inputs, tmpDir }) {
    const expected = release?.frontend[key];
    if (!expected || expected.fingerprint !== fingerprint) return null;
    try {
        // Verify the exact bytes that will be installed. Keep the previous index in place on every miss.
        await fs.cp(path.join(release.directory, key), tmpDir, { recursive: true, errorOnExist: true, force: false });
        if (!(await fs.lstat(tmpDir)).isDirectory()) throw new Error("invalid bundle directory");
        return await reuseDecision({ outDir: tmpDir, fingerprint, inputs, expected, fsi: fs });
    } catch (error) {
        return { reuse: false, reason: "cannot import release build: " + error.message };
    }
}
