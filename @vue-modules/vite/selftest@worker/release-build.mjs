// @DOC Tests promotion of a release bundle, including tampered bytes, a rewritten manifest and a pending quick activation.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { collectOutputs, MANIFEST, outputDigest } from "../include/build-output.mjs";
import { prepareReleaseBuild, releaseBuilds } from "../include/release-build.mjs";

export const system = true;
export const fixtureLifecycle = "One private release directory in runtime/temporary. Remove it in finally.";

export default async function () {
    const root = await fs.mkdtemp(path.join(ß.RUNTIME.temporary, "release-build-"));
    try {
        const key = "shop/en";
        const inputs = { mode: "production", isProduction: true, sourcemap: false, lang: "en" };
        const fingerprint = outputDigest(inputs);
        const releases = path.join(root, "releases");
        const tmpDir = path.join(root, "en.building");
        await fs.mkdir(tmpDir);
        await fs.writeFile(path.join(tmpDir, "index.html"), "original");
        const outputs = await collectOutputs(tmpDir, fs);
        const frontend = { [key]: { fingerprint, digest: outputDigest(outputs) } };
        await fs.mkdir(releases);
        await fs.writeFile(path.join(releases, "current-receipt.json"), JSON.stringify({ frontend }));
        const release = await releaseBuilds(root);
        const dir = path.join(release.directory, key);
        await fs.mkdir(path.dirname(dir), { recursive: true });
        await fs.rename(tmpDir, dir);
        const manifest = path.join(dir, MANIFEST);
        await fs.writeFile(manifest, JSON.stringify({ fingerprint, inputs, outputs }));
        const attempt = async () => {
            await fs.rm(tmpDir, { recursive: true, force: true });
            return prepareReleaseBuild({ release, key, fingerprint, inputs, tmpDir });
        };
        assert.equal((await attempt()).reuse, true);
        assert.equal(await fs.readFile(path.join(tmpDir, "index.html"), "utf8"), "original");
        assert.equal(await prepareReleaseBuild({ release, key, fingerprint: "changed", inputs, tmpDir }), null);
        await fs.writeFile(path.join(dir, "index.html"), "modified");
        assert.equal((await attempt()).reuse, false);
        await fs.writeFile(manifest, JSON.stringify({ fingerprint, inputs, outputs: await collectOutputs(dir, fs) }));
        assert.match((await attempt()).reason, /receipt mismatch/);
        await fs.unlink(manifest);
        assert.equal((await attempt()).reuse, false);
        await fs.writeFile(path.join(releases, "activation-pending.json"), "{}");
        assert.equal(await releaseBuilds(root), null);
    } finally {
        await fs.rm(root, { recursive: true, force: true });
    }
}
