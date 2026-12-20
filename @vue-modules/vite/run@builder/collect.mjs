// @DOC Collects Vue components/compounds from module directories
/*
    <div v-for="(c, k i) in components" :key="k">
        <component :is="c" />
    </div>

	import * as components from "@/some-components.mjs";
*/

import path from "node:path";
import { promises as fs } from "node:fs";

const TYPES = {
    components: {
        suffix: "-components",
        extension: ".vue",
    },
    compounds: {
        suffix: "-compounds",
        extension: ".mjs",
    },
};

// → the names of the barrels generated now; @vue-modules/vite-hmr removes every other one from its tree.
export default async function ({ buildname, root, overlayDir }) {

    const names = [];
    const maps = {};
    for (const key in TYPES) maps[key] = new Map();

    for (const dir of this.fun.vueTargetDirectories(buildname))
        for (const module of ß.modules().filter((module) => (ß.ModuleManager.getModuleContext(module).folders || []).includes(dir))) {
            const moduleDir = await this.run.resolveModuleVueDir({ module, dir, overlayDir });
            if (!moduleDir) continue;

            const entries = await fs.readdir(moduleDir, { withFileTypes: true });
            const directories = entries.filter((entry) => entry.isDirectory());

            for (const directory of directories)
                for (const [type, config] of Object.entries(TYPES))
                    if (directory.name.endsWith(config.suffix)) {
                        const name = directory.name;
                        const files = await fs.readdir(path.join(moduleDir, name));
                        const matchingFiles = files.filter((file) => path.extname(file) === config.extension);

                        if (matchingFiles.length > 0) {
                            if (!maps[type].has(name)) {
                                maps[type].set(name, new Map());
                            }
                            maps[type].get(name).set(module, matchingFiles);
                        }
                    }
        }

    for (const [type, config] of Object.entries(TYPES)) {
        for (const [name, moduleFiles] of maps[type]) {
            const content = [`// Collected ${type} for ${name}`];
            const exports = [];

            for (const [module, files] of moduleFiles) {
                for (const file of files) {
                    const id = path.basename(file, config.extension).replace(/-/g, "_");
                    content.push(`import ${id} from "./${module}/${name}/${file}";`);
                    exports.push(id);
                }
            }

            if (exports.length > 0) {
                content.push(`\nexport { ${exports.sort().join(", ")} };\n`);
                const outputPath = path.join(root, `${name}.mjs`);
                await this.run.writeGenerated(outputPath, content.join("\n"));
                names.push(`${name}.mjs`);
            }
        }
    }
    return names;
}
