// @DOC Loads and stores Vue component exports per build/module
import { promises as fs } from "node:fs";
import path from "node:path";
import { parse } from "@vue/compiler-sfc";

async function extractVueExports(filePath) {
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

        return exports;
    } catch (err) {
        this.error(`Error parsing exports in ${filePath}:`, err);
    }

    return null;
}

const componentsMap = new Map();

export function get({ build, module, channel } = {}) {
    if ([build, module, channel].includes(undefined)) this.err("Undefined mandatory argument parameters.", { build, module, channel });
    const { exports, gptText } = componentsMap.get(build)?.get(module)?.get(channel) || {};
    return { exports, gptText };
}

// The builds a module's vue directory belongs to: every build for vue/ (vue@dev/ and vue@prod/ in their run mode), the
// named one for <build>.vue/, and for vue@<name>/ the builds whose thread is called <name> or carries the role <name>.
// This repeats the collecting rule of @vue-modules/vite/fun@builder/vueTargetDirectories.mjs, a builder-thread function
// this store cannot call; that rule's vue@<role>.<prop>:<value>/ form is not registered here.
function buildsOf(directory, builds) {
    if (directory === "vue") return builds;
    if (directory === "vue@dev") return ß.DEV ? builds : [];
    if (directory === "vue@prod") return ß.PROD ? builds : [];
    if (directory.endsWith(".vue")) return [directory.split(".")[0]];
    if (!directory.startsWith("vue@")) return [];
    const name = directory.slice("vue@".length);
    return builds.filter((build) => build === name || Object.keys(ß.thread(build)?.roles || {}).includes(name));
}

export async function loadVueComponents({ builds = [] } = {}) {
    //for (const build of builds) componentsMap.set(build, new Map());

    const modules = ß.modules();

    for (const module of modules) {
        const context = ß.ModuleManager.getModuleContext(module);
        const vueDirs = context.folders.filter((f) => buildsOf(f, builds).length > 0);

        //if (vueDirs.length > 0) for (const build of builds) componentsMap.get(build).set(module, new Map());

        for (const directory of vueDirs) {
            const dir = path.join(context.repository, context.collection, module, directory);
            let entries;
            try {
                entries = await fs.readdir(dir, { withFileTypes: true });
            } catch (err) {
                đ(err);
                continue; // If directory doesn't exist or not accessible
            }

            for (const entry of entries) {
                const file = entry.name;
                if (entry.isFile() && file.endsWith(".vue")) {
                    const vueFile = path.join(dir, file);
                    const exports = await extractVueExports.call(this, vueFile);

                    const gptFile = path.join(dir, `${path.basename(vueFile, ".vue")}.gpt`);
                    const gptText = await fs.readFile(gptFile, "utf-8").catch(() => undefined);

                    for (const bdir of buildsOf(directory, builds)) {
                        const channel = file.split(".")[0];

                        const o = {};
                        if (exports) o.exports = exports;
                        if (gptText) o.gptText = gptText;
//if (!componentsMap.get(bdir)) Ł(bdir, directory);
                      
                      	if (!componentsMap.get(bdir)) componentsMap.set(bdir, new Map());
                      	if (!componentsMap.get(bdir).get(module)) componentsMap.get(bdir).set(module, new Map());
                        componentsMap.get(bdir).get(module).set(channel, o);
                    }
                }
            }
        }
    }

    return componentsMap;
}
