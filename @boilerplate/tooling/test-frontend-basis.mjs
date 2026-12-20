// @DOC Check private production prebuild inputs against the real builder's promotion and file verification rules.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { MANIFEST, collectOutputs, outputDigest } from "../../@vue-modules/vite/include/build-output.mjs";
import { prepareReleaseBuild, releaseBuilds } from "../../@vue-modules/vite/include/release-build.mjs";

await fs.mkdir("runtime/temporary", { recursive: true });
const scratch = await fs.mkdtemp(path.resolve("runtime/temporary/frontend-test-"));
const root = path.join(scratch, "fixture");
const receipt = path.join(root, "releases/current-receipt.json");
const report = path.join(root, "log/current/threads/App.builder/current/frontend.json");
const outputs = {};
const builds = {};
const save = async (file, value) => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify(value));
};

async function build(lang, extra = {}) {
    const key = "shop/" + lang;
    const directory = path.join(root, "index", key);
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, "index.html"), "page");
    const inputs = { mode: "production", isProduction: true, sourcemap: false, lang, ...extra };
    const fingerprint = createHash("sha256").update(JSON.stringify(inputs)).digest("hex");
    const files = await collectOutputs(directory, fs);
    await save(path.join(directory, MANIFEST), { buildname: "shop", lang, inputs, fingerprint, outputs: files });
    outputs[key] = { fingerprint, digest: outputDigest(files) };
    builds[key] = { inputs, key, fingerprint };
    return directory;
}

async function prepare(label) {
    const output = path.join(scratch, label);
    execFileSync(process.execPath, ["@boilerplate/tooling/frontend-basis.mjs", root, "App", output]);
    return releaseBuilds(output);
}

try {
    assert.equal(await prepare("empty"), null);
    await build("en");
    await build("hu");
    await build("fr", { mode: "development", isProduction: false });
    await build("it", { sourcemap: true });
    await fs.writeFile(path.join(await build("es"), "index.html"), "edit");
    await fs.writeFile(path.join(await build("pt"), "extra"), "unlisted");
    await build("de");
    outputs["shop/de"].digest = "a".repeat(64);
    const link = await build("pl");
    await fs.rename(link, path.join(root, "outside"));
    await fs.symlink(path.join(root, "outside"), link);
    outputs["../../private"] = outputs["shop/en"];
    await save(receipt, { frontend: outputs, files: { secret: true } });
    const release = await prepare("previous");
    assert.deepEqual(Object.keys(release.frontend).sort(), ["shop/en", "shop/hu"]);
    assert.deepEqual((await fs.readdir(path.join(release.directory, "shop"))).sort(), ["en", "hu"]);
    const selection = { release, ...builds["shop/en"], tmpDir: path.join(scratch, "import") };
    assert.equal((await prepareReleaseBuild(selection)).reuse, true);
    assert.equal(await prepareReleaseBuild({ ...selection, fingerprint: "b".repeat(64) }), null);
    await fs.writeFile(path.join(release.directory, "shop/en/index.html"), "tampered in transit");
    assert.equal((await prepareReleaseBuild({ ...selection, tmpDir: path.join(scratch, "changed") })).reuse, false);
    await save(receipt, { files: {} });
    await save(report, { "shop/en": outputs["shop/en"] });
    assert.deepEqual(Object.keys((await prepare("backend-only")).frontend), ["shop/en"]);
    assert.equal(await fs.readFile(path.join(root, "index/shop/en/index.html"), "utf8"), "page");
    console.log("Frontend prebuild reuse checks passed");
} finally {
    await fs.rm(scratch, { recursive: true, force: true });
}
