// @DOC Extracts manual from comment tags and manual.{lang}.md files
import extract from "extract-comments";
import { promises as fs } from "fs";
import path from "path";
import showdown from "showdown";

const converter = new showdown.Converter({
    tables: true,
    strikethrough: true,
});
showdown.setFlavor("github");

export default async function({ lang = ß.DEFAULT_LANG, tag = "EN" } = {}) {
    // Counted so that selftest@worker/manual-release-only.mjs can prove a normal boot extracted nothing.
    this.store.manualExtractions.record();
    const MANUAL_COLLECTION_ORDER = [
        "@login-modules",
        "@admin-modules",
        "@users-modules",
        "@database-modules",
        "@vuetiform-modules",
        "@vue-modules",
        "@gui-modules",
        "@system-modules",
        "@network-modules",
        "@sensor-modules",
        "@fox-modules",
    ];
    const MANUAL_MODULE_ORDER = {
        "@login-modules": ["locallogin", "google-login", "ip-login", "userlist"],
        "@admin-modules": ["adminpage", "admin-assistant", "admin-search"],
        "@users-modules": ["preferences"],
        "@database-modules": ["database-view", "collections", "database-document-view", "database-queries-view", "basedata", "catalog", "datapoints", "timeseries", "calculation", "conversations-view", "vmfunctions"],
        "@vuetiform-modules": ["vuetiform-files", "sheetjs"],
        "@vue-modules": ["vuetify-themes", "languageselector", "keyboard", "context-menu", "snackbars"],
        "@gui-modules": ["pages", "html-page", "md-page", "timeline"],
        "@system-modules": ["systemlogs", "mcp-server"],
        "@network-modules": ["zerotier"],
        "@fox-modules": ["fox"],
    };

    function preferredIndex(list, value) {
        const index = list.indexOf(value);
        return index === -1 ? Number.MAX_SAFE_INTEGER : index;
    }

    function compareByPreferredOrder(a, b, preferred = []) {
        const preferredA = preferredIndex(preferred, a);
        const preferredB = preferredIndex(preferred, b);
        if (preferredA !== preferredB) return preferredA - preferredB;
        return a.localeCompare(b);
    }

    function getLinkToSource(filepath, line = 1, title, isFolder = false) {
        if (ß.MODE === "production") return "";
        const isMdFile = filepath.endsWith(".md");
        const linkbase = ß.EDITOR_LINKBASE || "https://" + ß.HOSTNAME + ":9001";
        let displayName = title || path.basename(filepath);
        if (isFolder) displayName = "/" + displayName;
        if (!isMdFile) displayName += ":" + line;
        return `\n\n[\`${displayName}\`](${linkbase}${filepath}?line=${line})\n\n`;
    }

    async function readManualFile(dir) {
        const manualFile = path.join(dir, `manual.${lang}.md`);
        try {
            const content = await fs.readFile(manualFile, "UTF8");
            const dirName = path.basename(dir);
            const link = getLinkToSource(manualFile, 1, dirName, true);
            return content + link;
        } catch (e) {
            return "";
        }
    }

    async function extractDocFromFile(file) {
        const doctag = "@" + tag;
        if (!file.endsWith(".mjs")) return "";

        const content = await fs.readFile(file, "UTF8");
        let doc = "";

        extract(content)
            .filter((c) => c.value.startsWith(doctag))
            .forEach((c) => {
                const text = c.value.substring(doctag.length + 1).trim();
                doc += text + "\n";
                if (text.length > 0) {
                    doc += getLinkToSource(file, c.loc.start.line);
                }
            });

        return doc;
    }

    async function getModuleFiles(dir) {
        const entries = await fs.readdir(dir, { withFileTypes: true });
        const files = await Promise.all(
            entries.map(async (entry) => {
                const fullPath = path.resolve(dir, entry.name);
                if (entry.name === "node_modules") return [];
                return entry.isDirectory() ? getModuleFiles(fullPath) : fullPath;
            }),
        );
        return files.flat();
    }

    async function processModule(module) {
        const context = ß.ModuleManager.getModuleContext(module);
        const baseDir = path.join(context.repository, context.collection, module);
        const files = await getModuleFiles(baseDir);

        let text = "";

        // Read manual.{lang}.md from module directory
        text += await readManualFile(baseDir);

        for (const file of files) {
            text += await extractDocFromFile(file);
        }

        return text;
    }

    async function processBoilerplate() {
        const baseDir = path.join(ß.CWD, "@boilerplate");
        const files = await getModuleFiles(baseDir);
        let text = "";

        // Read manual.{lang}.md from @boilerplate directory
        text += await readManualFile(baseDir);

        for (const file of files) {
            text += await extractDocFromFile(file);
        }
        return text;
    }

    async function getModuleCollections() {
        const entries = await fs.readdir(ß.CWD, { withFileTypes: true });
        return entries
            .filter((e) => e.isDirectory())
            .filter((e) => e.name.endsWith("-modules") || e.name.endsWith("-loaders"))
            .map((e) => path.join(ß.CWD, e.name))
            .sort((a, b) => compareByPreferredOrder(path.basename(a), path.basename(b), MANUAL_COLLECTION_ORDER));
    }

    function getLoadedModulesByCollection() {
        const modulesByCollection = new Map();
        const modules = Array.from(ß.ModuleManager.listModules());

        for (const module of modules) {
            const context = ß.ModuleManager.getModuleContext(module);
            const collectionDir = path.join(context.repository, context.collection);
            if (!modulesByCollection.has(collectionDir)) modulesByCollection.set(collectionDir, []);
            modulesByCollection.get(collectionDir).push(module);
        }

        for (const [collectionDir, moduleList] of modulesByCollection.entries()) {
            const collectionName = path.basename(collectionDir);
            moduleList.sort((a, b) => compareByPreferredOrder(a, b, MANUAL_MODULE_ORDER[collectionName] || []));
        }

        return modulesByCollection;
    }

    async function processCollectionsAndModules() {
        const collections = await getModuleCollections();
        const modulesByCollection = getLoadedModulesByCollection();
        let text = "";

        for (const collectionDir of collections) {
            text += await readManualFile(collectionDir);
            const modules = modulesByCollection.get(collectionDir) || [];
            for (const module of modules) text += await processModule(module);
        }

        return text;
    }

    async function readBaseManual() {
        const context = ß.ModuleManager.getModuleContext("documentation");
        const manualFile = path.join(context.repository, context.collection, "documentation", `manual.${lang}.md`);
        try {
            const content = await fs.readFile(manualFile, "UTF8");
            const link = getLinkToSource(manualFile, 1, `manual.${lang}.md`);
            return content + link;
        } catch (e) {
            return "";
        }
    }

    async function generateManual() {
        let md = "";

        // Base manual from documentation/
        md += await readBaseManual();

        let moduleContent = "";
        moduleContent += await processBoilerplate();
        moduleContent += await processCollectionsAndModules();

        if (moduleContent.trim()) {
            md += "\n\n";
            md += moduleContent;
        }

        return md;
    }

    function generateHTML(md) {
        return `
<!DOCTYPE html>
<html lang="${lang}">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Manual - ${ß.HOSTNAME}</title>
    <style>
        .markdown-body {
            box-sizing: border-box;
            min-width: 200px;
            max-width: 980px;
            margin: 0 auto;
            padding: 45px;
        }
        @media (max-width: 767px) {
            .markdown-body { padding: 15px; }
        }
    </style>
</head>
<body>
    <article class="markdown-body">
        ${converter.makeHtml(md)}
    </article>
</body>
</html>`;
    }

    const md = await generateManual();
    const html = generateHTML(md);

    return { md, html };
}
