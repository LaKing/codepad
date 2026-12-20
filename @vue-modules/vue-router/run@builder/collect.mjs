// @DOC Extracts Vue components with path/link exports for router
import path from "node:path";
import { promises as fs } from "node:fs";
import { parse } from "@vue/compiler-sfc";

export default async function collect({ buildname, root, overlayDir, prefix = null } = {}) {
    const extractVueExports = async (filePath) => {
        const source = await fs.readFile(filePath, "utf-8");
        const { descriptor } = parse(source);

        const script = descriptor.script;
        if (!script) return null;

        const exportMatch = script.content.match(/export\s+default\s*({[\s\S]*?})/m);
        if (!exportMatch) return null;

        try {
            const objectStr = exportMatch[1].trim();
            const fn = new Function(`return ${objectStr}`);
            const exports = fn();

            if (exports.path || exports.link) {
                return exports;
            }
        } catch (err) {
            this.error(`Error parsing exports in ${filePath}:`, err);
            this.ntc(script.content);
        }

        return null;
    };

    const content = ["// Router components collection"];
    const imports = [];
    const exports = [];

    const filePrefixFilter = prefix ? (file) => file.startsWith(prefix + ".") : (file) => file.split(".").length === 2;

    const modules = ß.modules();

    for (const dir of this.ingress(ß.module.vite).fun.vueTargetDirectories(buildname)) {
        const vue_modules = modules.filter((module) => (ß.ModuleManager.getModuleContext(module).folders || []).includes(dir));

        for (const module of vue_modules) {
            const moduleDir = await this.ingress(ß.module.vite).run.resolveModuleVueDir({ module, dir, overlayDir });
            if (!moduleDir) continue;

            try {
                const entries = await fs.readdir(moduleDir);
                const vueFiles = entries.filter((file) => path.extname(file) === ".vue").filter(filePrefixFilter);

                for (const file of vueFiles) {
                    const fullPath = path.join(moduleDir, file);
                    const componentExports = await extractVueExports(fullPath);
                    if (componentExports) {
                        // Sanitize to a valid JS identifier — module names may contain "-" and,
                        // for @dev/@prod mode-gated module folders, "@" (e.g. socketio-demo@dev).
                        // The import PATH below stays the real (quoted) directory name.
                        const mi = module.replace(/[^A-Za-z0-9_$]/g, "_");
                        const id = prefix ? file.split(".")[1] : file.split(".")[0];
                        imports.push(`import ${mi}_${id} from "./${module}/${file}"`);
                        exports.push(mi + "_" + id);
                    }
                }
            } catch (err) {
                console.error(`Error processing module ${module}:`, err);
            }
        }
    }

    content.push(...imports);
    content.push("");
    content.push(`export { ${exports.sort().join(", ")} };`);

    const outputFile = path.join(root, "router-components.mjs");
    await this.ingress(ß.module.vite).run.writeGenerated(outputFile, content.join("\n"));
}
