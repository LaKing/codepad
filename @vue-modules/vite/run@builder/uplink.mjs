// @DOC Creates symlinks for module vue folders in build directory
import { promises as fs } from "fs";
import path from "node:path";

// Idempotent symlink: a link that already points to `source` stays (to a watching Vite,
// see @vue-modules/vite-hmr, relinking removes and adds every file below it); any other link
// is removed first so repeated builds don't fail with EEXIST. We only unlink — never recursively
// rm — so an accidentally-real directory at that path is preserved (and the
// symlink call below will then surface EEXIST as before).
async function ensureSymlink(source, destination) {
    try {
        const stat = await fs.lstat(destination);
        if (stat.isSymbolicLink()) {
            if ((await fs.readlink(destination)) === source) return;
            await fs.unlink(destination);
        }
    } catch (err) {
        if (err.code !== "ENOENT") throw err;
    }
    await fs.symlink(source, destination);
}

export default async function ({ buildname, root = path.join(ß.RUNTIME.root, "vue", buildname), overlayDir }) {
    const modules = ß.ModuleManager.listModules();
    const targets = this.fun.vueTargetDirectories(buildname);

    // we will use links to each module's vue folder
    for (const dir of targets) {
        const vue_modules = modules.filter((module) => (ß.ModuleManager.getModuleContext(module).folders || []).includes(dir));
        for (const module of vue_modules) {
            const source = await this.run.resolveModuleVueDir({ module, dir, overlayDir });
            const destination = path.join(root, module);
            if (!source) {
                try {
                    const stat = await fs.lstat(destination);
                    if (stat.isSymbolicLink()) await fs.unlink(destination);
                } catch {
                    // already absent
                }
                continue;
            }
            try {
                await ensureSymlink(source, destination);
            } catch (err) {
                this.error(`Failed to create symlink for ${source} as ${destination}`, err);
            }
        }
    }
    // we want the build module's vue folder files to be available in the build's root
    const files = await fs.readdir(path.join(root, buildname));
    for (const file of files) {
        const source = path.resolve(path.join(root, buildname, file));
        const destination = path.resolve(path.join(root, file));
        try {
            await ensureSymlink(source, destination);
        } catch (err) {
            this.error(`Failed to create symlink for ${source} as ${destination}`, err);
        }
    }
}
