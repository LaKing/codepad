// @DOC Offer the last production bundles to a private prebuild. The builder recomputes its inputs and checks each copied output before promotion.
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { MANIFEST, reuseDecision } from "../../@vue-modules/vite/include/build-output.mjs";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const digest = /^[a-f0-9]{64}$/;

// A backend-only quick release can leave the current builder running without listing its output in the new receipt.
// Use the builder's report in that case. No source, secrets, database or production configuration enter the prebuild.
async function previous(root, starter) {
    for (const [file, receipt] of [
        ["releases/current-receipt.json", true],
        ["log/current/threads/" + starter + ".builder/current/frontend.json", false],
    ]) {
        try {
            const value = JSON.parse(await fs.readFile(path.join(root, file), "utf8"));
            const builds = receipt ? value.frontend : value;
            if (builds && typeof builds === "object" && !Array.isArray(builds) && Object.keys(builds).length) return builds;
        } catch {
            // Missing or incomplete history only costs a build.
        }
    }
    return {};
}

async function prepare(root, starter, output) {
    const index = path.join(root, "index");
    const frontend = {};
    for (const [key, expected] of Object.entries(await previous(root, starter))) {
        if (!/^[\w-]+\/[\w-]+$/.test(key) || !digest.test(expected?.fingerprint) || !digest.test(expected?.digest)) continue;
        const outDir = path.join(index, key);
        try {
            if ((await fs.realpath(outDir)) !== outDir) continue;
            const manifest = path.join(outDir, MANIFEST);
            if (!(await fs.lstat(manifest)).isFile()) continue;
            const { inputs, buildname, lang } = JSON.parse(await fs.readFile(manifest, "utf8"));
            if (key !== buildname + "/" + lang || inputs.lang !== lang || inputs.mode !== "production" || inputs.isProduction !== true || inputs.sourcemap !== false) continue;
            const fingerprint = hash(JSON.stringify(inputs));
            const checked = await reuseDecision({ outDir, fingerprint, inputs, expected, fsi: fs });
            if (!checked.reuse) continue;
            await fs.cp(outDir, path.join(output, "bundles", key), { recursive: true, force: false, errorOnExist: true });
            frontend[key] = { fingerprint, digest: checked.digest };
        } catch {
            // The live directory can change during the read. The builder checks the transferred bytes again.
        }
    }
    const count = Object.keys(frontend).length;
    if (!count) return;
    // releaseBuilds() looks in the directory named by the receipt hash. This private receipt describes only the
    // input bundles. The new image gets its own fresh manifest from attach-frontend after the builder finishes.
    const receipt = JSON.stringify({ frontend });
    const destination = path.join(output, "releases", hash(receipt));
    await fs.mkdir(destination, { recursive: true });
    await fs.rename(path.join(output, "bundles"), path.join(destination, "frontend"));
    await fs.writeFile(path.join(output, "releases/current-receipt.json"), receipt, { flag: "wx" });
    console.log("Frontend prebuild: " + count + " verified prior production bundles available for reuse");
}

const [root, starter, output] = process.argv.slice(2);
if (!root || !/^[\w-]+$/.test(starter ?? "") || !output) throw new Error("Usage: frontend-basis.mjs <production runtime> <starter> <scratch>");
await prepare(path.resolve(root), starter, output);
