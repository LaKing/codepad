// @DOC Scans Vue components for cross-module @/ imports and impose() calls, validates all dependencies are resolvable
import path from "node:path";
import { promises as fs } from "node:fs";

const IMPORT_PATTERN = /import\s+.*?\s+from\s+["']@\/([^/"']+)/g;
const IMPOSE_PATTERN = /impose\(\s*["']([^"']+)["']\s*\)/g;

async function scanFile(filePath) {
    const content = await fs.readFile(filePath, "utf-8");
    const importDeps = new Set();
    const imposeDeps = new Set();
    let match;

    while ((match = IMPORT_PATTERN.exec(content)) !== null) {
        importDeps.add(match[1]);
    }
    IMPORT_PATTERN.lastIndex = 0;

    while ((match = IMPOSE_PATTERN.exec(content)) !== null) {
        imposeDeps.add(match[1]);
    }
    IMPOSE_PATTERN.lastIndex = 0;

    return { importDeps, imposeDeps };
}

async function walkDir(dir, extension) {
    const results = [];
    let entries;
    try {
        entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
        return results;
    }
    for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            results.push(...(await walkDir(fullPath, extension)));
        } else if (entry.name.endsWith(extension)) {
            results.push(fullPath);
        }
    }
    return results;
}

export default async function ({ buildname, root, overlayDir, throwOnError = false }) {
    const dependencies = {};
    const modules = ß.modules();
    const errors = [];

    // Determine which modules have vue directories in this build (i.e. are resolvable via @/).
    // A directory without a single file does not count. Git carries no empty directory, so a checkout and a
    // deployment that kept one listed different modules, and the generated list below is a source file of the
    // build: every application was rebuilt for a difference nothing could import.
    const availableInBuild = new Set();
    for (const dir of this.fun.vueTargetDirectories(buildname)) {
        const vueModules = modules.filter((module) => (ß.ModuleManager.getModuleContext(module).folders || []).includes(dir));
        for (const module of vueModules) {
            const moduleDir = await this.run.resolveModuleVueDir({ module, dir, overlayDir });
            if (!moduleDir) continue;
            if ((await walkDir(moduleDir, "")).length > 0) availableInBuild.add(module);
        }
    }

    for (const dir of this.fun.vueTargetDirectories(buildname)) {
        const vueModules = modules.filter((module) => (ß.ModuleManager.getModuleContext(module).folders || []).includes(dir));

        for (const module of vueModules) {
            const moduleDir = await this.run.resolveModuleVueDir({ module, dir, overlayDir });
            if (!moduleDir) continue;

            const vueFiles = await walkDir(moduleDir, ".vue");
            const mjsFiles = await walkDir(moduleDir, ".mjs");

            for (const file of [...vueFiles, ...mjsFiles]) {
                const { importDeps, imposeDeps } = await scanFile(file);
                const relFile = path.join(dir, path.relative(moduleDir, file));

                // Validate impose() calls — every imposed module must exist
                for (const dep of imposeDeps) {
                    if (!modules.includes(dep)) {
                        errors.push(`${module}/${relFile}: impose("${dep}") — module "${dep}" does not exist`);
                        continue;
                    }
                    if (!availableInBuild.has(dep)) {
                        errors.push(`${module}/${relFile}: impose("${dep}") — module "${dep}" has no vue directory in build "${buildname}"`);
                        continue;
                    }
                }

                // Validate @/ imports — referenced modules must be available in build
                for (const dep of importDeps) {
                    // Skip self-references and generated aggregate files
                    if (dep === module) continue;
                    if (dep.endsWith("-components") || dep.endsWith("-compounds")) continue;

                    if (!availableInBuild.has(dep)) {
                        // Only error if it's a known module that's missing from the build
                        // (unknown names could be generated files or aliases)
                        if (modules.includes(dep)) {
                            errors.push(`${module}/${relFile}: import from @/${dep} — module has no vue directory in build "${buildname}"`);
                        }
                    }

                    // Track dependency graph (only for actual modules)
                    if (dep === module) continue;
                    if (!modules.includes(dep)) continue;
                    if (!dependencies[module]) dependencies[module] = new Set();
                    dependencies[module].add(dep);
                }
            }
        }
    }

    // Fail the build if any imposed dependencies are unresolvable
    if (errors.length > 0) {
        if (throwOnError) {
            throw new Error(`Unresolvable frontend dependencies:\n${errors.join("\n")}`);
        }
        console.error("\n\x1b[31m[frontend-dependencies] Unresolvable frontend dependencies:\x1b[0m");
        for (const error of errors) {
            console.error(`  \x1b[31m✗\x1b[0m ${error}`);
        }
        console.error("");
        process.exit(108);
    }

    // Generate available-modules.mjs for runtime impose validation
    const moduleList = Array.from(availableInBuild).sort();
    const generated = [
        "// Generated by frontendDependencies scanner — do not edit",
        `export const availableModules = new Set(${JSON.stringify(moduleList)});`,
        "",
    ].join("\n");
    await this.run.writeGenerated(path.join(root, "available-modules.mjs"), generated);

    // Returns the graph and never writes ß: post-boot callers (vite-hmr rebuild) run after core/seal.mjs locked every
    // top-level ß binding. Publishing ß.frontendDependencies is the builder boot step's job (module@builder.mjs).

    // Log summary
    const totalRelations = Object.values(dependencies).reduce((sum, deps) => sum + deps.size, 0);
    // Per-buildname success confirmation — one line per build target (5 on a normal boot).
    // The failure path (unresolved @/ import or impose target) is loud and fatal (exit 108,
    // below), so this "all resolved" line is pure confirmation noise on the happy path.
    // Demoted to debug (recoverable with the `debug` arg).
    this.debug(`Frontend [${buildname}]: ${totalRelations} dependencies across ${Object.keys(dependencies).length} modules — all resolved`);

    return dependencies;
}
