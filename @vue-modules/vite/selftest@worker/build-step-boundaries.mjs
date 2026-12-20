// @DOC Register one required measured step per Vite build/language without starting a builder or compiling any frontend.
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

export const fixtureLifecycle = "Temporary directories and a child-process registration double only; no framework, Vite server or database starts, and the directory is removed in finally.";

export default async function () {
    await mkdir(ß.RUNTIME.temporary, { recursive: true });
    const scratch = await mkdtemp(path.join(ß.RUNTIME.temporary, "build-steps-"));
    const source = fileURLToPath(new URL("../module@builder.mjs", import.meta.url));
    const script = `
        import assert from "node:assert/strict";
        import { mkdir } from "node:fs/promises";
        import { pathToFileURL } from "node:url";
        const root = process.argv[2];
        for (const name of ["admin", "fox"]) await mkdir(root + "/vue/" + name, { recursive: true });
        const threads = { admin: { roles: { servers: { build: "admin" } } }, fox: { roles: { servers: { build: "fox" } }, build: { languages: { en: true } } } };
        const thread = Object.assign(name => threads[name], { list: () => Object.keys(threads) });
        globalThis.ß = { THREAD: "builder", thread, RUNTIME: { root, index: root + "/index" }, LANGUAGES: { en: true, hu: true }, hooks: {}, module: {} };
        const steps = [], builds = [];
        const context = { impose: value => value, ingress: () => ({ run: {} }),
            bootstep: sequence => ({ register: (run, options) => steps.push({ sequence, run, options }) }),
            run: { build: async value => builds.push(value.buildname + "/" + value.lang) } };
        await (await import(pathToFileURL(process.argv[1]))).default.call(context);
        const measured = steps.filter(step => step.sequence === 8100);
        assert.equal(measured.length, 3);
        assert.deepEqual(measured.map(step => step.options.stepname), ["Vite build admin/en", "Vite build admin/hu", "Vite build fox/en"]);
        assert.ok(measured.every(step => step.options.required !== false));
        for (const step of measured) await step.run();
        assert.deepEqual(builds, ["admin/en", "admin/hu", "fox/en"]);
    `;
    try {
        await promisify(execFile)(process.execPath, ["--input-type=module", "--eval", script, source, scratch], { timeout: 30000 });
    } finally {
        await rm(scratch, { recursive: true, force: true });
    }
}
