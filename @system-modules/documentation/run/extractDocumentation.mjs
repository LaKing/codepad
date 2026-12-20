// @DOC Extracts DOC comments into full docs
import extract from "extract-comments";
import { promises as fs } from "fs";
import path from "path";

export default async function({ lang = ß.DEFAULT_LANG, tag = "DOC", include = [] } = {}) {

    function getLinkToSource(filepath, line = 1) {
        if (ß.MODE === "production") return "";
        const file = path.basename(filepath);
        const linkbase = ß.EDITOR_LINKBASE || "https://" + ß.HOSTNAME + ":9001";
        return `\n\n[\`${file}:${line}\`](${linkbase}${filepath}?line=${line})\n\n`;
    }

    async function extractDocFromFile(file) {
        const doctag = "@" + tag;
        if (!file.endsWith(".mjs")) return "";

        const content = await fs.readFile(file, "UTF8");
        let doc = "";

        // Process JS/MJS files for doc comments
        const comments = extract(content).filter((c) => c.value.startsWith(doctag));

        // Skip the first @DOC comment if it's at the beginning of the file (line 1-2)
        // as it's used as the file description in the Files table
        const startIndex = (comments.length > 0 && comments[0].loc.start.line <= 2) ? 1 : 0;

        comments.slice(startIndex).forEach((c) => {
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

    // Get the first sentence of a markdown file as description.
    // Joins the hard-wrapped lines of the first paragraph first, so a sentence
    // spanning source lines is not cut mid-phrase, then truncates long
    // sentences at a word boundary.
    async function getFirstSentence(filePath, maxLength = 160) {
        try {
            const content = await fs.readFile(filePath, "UTF8");
            const paragraph = [];
            for (const line of content.split("\n")) {
                const trimmed = line.trim();
                if (trimmed.startsWith("#") || !trimmed) {
                    if (paragraph.length > 0) break; // paragraph ended
                    continue; // skip headings and blanks before the first paragraph
                }
                paragraph.push(trimmed);
            }
            const text = paragraph.join(" ");
            if (!text) return "";
            const match = text.match(/^.*?\.(?=\s|$)/);
            let sentence = match ? match[0] : text;
            if (sentence.length > maxLength) {
                const cut = sentence.lastIndexOf(" ", maxLength - 1);
                sentence = sentence.substring(0, cut > 40 ? cut : maxLength).trimEnd() + " …";
            }
            return sentence;
        } catch (err) {
            // File doesn't exist
        }
        return "";
    }

    // Determine file type/role based on path and filename
    function getFileType(filePath, baseDir) {
        const relativePath = filePath.substring(baseDir.length + 1);
        const fileName = path.basename(filePath);
        const dirName = path.dirname(relativePath);

        if (fileName === "module.mjs") return "init";
        if (fileName.startsWith("module@")) return "init@" + fileName.match(/module@(.+)\.mjs/)?.[1];
        if (fileName.startsWith("ß.")) return "global";
        if (fileName === "threads.mjs") return "threads";
        if (dirName.startsWith("hooks")) return "hooks";
        if (dirName.startsWith("rpc")) return "rpc";
        if (dirName.startsWith("fun")) return "fun";
        if (dirName.startsWith("run")) return "run";
        if (dirName.startsWith("store")) return "store";
        if (dirName.endsWith(".vue") || /^vue@[^/]+$/.test(dirName)) return "vue";
        if (fileName.endsWith(".md")) return "docs";
        return "other";
    }

    // Get first @DOC comment from a file as description
    async function getFirstDocComment(filePath) {
        const doctag = "@" + tag;
        if (!filePath.endsWith(".mjs")) return "";

        try {
            const content = await fs.readFile(filePath, "UTF8");
            const comments = extract(content).filter((c) => c.value.startsWith(doctag));
            if (comments.length > 0) {
                const text = comments[0].value.substring(doctag.length + 1).trim();
                // Get first line or sentence
                const firstLine = text.split("\n")[0].split(". ")[0];
                return firstLine.substring(0, 80);
            }
        } catch (err) {
            // File doesn't exist or can't be parsed
        }
        return "";
    }

    // Generate files table for a module
    async function generateFilesTable(files, baseDir) {
        const linkbase = ß.EDITOR_LINKBASE || "https://" + ß.HOSTNAME + ":9001";
        const mjsFiles = files.filter(f => f.endsWith(".mjs"));

        if (mjsFiles.length === 0) return "";

        let table = "### Files\n\n";
        table += "| File | Type | Description |\n";
        table += "|------|------|-------------|\n";

        for (const file of mjsFiles.sort()) {
            const fileName = path.basename(file);
            const fileType = getFileType(file, baseDir);
            const description = await getFirstDocComment(file);
            const link = ß.MODE === "production" ? fileName : `[\`${fileName}\`](${linkbase}${file}?line=1)`;
            table += `| ${link} | ${fileType} | ${description || "-"} |\n`;
        }

        return table + "\n";
    }

    // Generate npm packages section if npm.sh or vue.sh exists
    async function generateNpmSection(baseDir) {
        const linkbase = ß.EDITOR_LINKBASE || "https://" + ß.HOSTNAME + ":9001";
        const npmShPath = path.join(baseDir, "npm.sh");
        const vueShPath = path.join(baseDir, "vue.sh");

        let section = "";

        for (const shPath of [npmShPath, vueShPath]) {
            try {
                const content = await fs.readFile(shPath, "UTF8");
                const fileName = path.basename(shPath);
                const trimmedContent = content.trim();

                if (trimmedContent) {
                    // Extract package names from npm install commands
                    const packages = trimmedContent
                        .split("\n")
                        .map(line => line.trim())
                        .filter(line => line.startsWith("npm install"))
                        .map(line => line.replace(/^npm install\s+/, "").replace(/\s+--\w+/g, "").trim())
                        .filter(Boolean);

                    if (packages.length > 0) {
                        const link = ß.MODE === "production" ? fileName : `[\`${fileName}\`](${linkbase}${shPath}?line=1)`;
                        section += `### NPM Packages (${link})\n\n`;
                        section += "```\n" + packages.join("\n") + "\n```\n\n";
                    }
                }
            } catch (err) {
                // File doesn't exist, skip
            }
        }

        return section;
    }

    // Transform markdown headings to be one level deeper (# -> ##, ## -> ###, etc.)
    function demoteHeadings(content) {
        return content.replace(/^(#{1,5})\s/gm, "$1# ");
    }

    // Process module.md content: extract title description, skip first heading, demote rest
    function processModuleMdContent(content) {
        const lines = content.split("\n");
        let description = "";
        let startIndex = 0;

        // Check if first non-empty line is a # heading with module name
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i].trim();
            if (!line) continue;

            if (line.startsWith("# ")) {
                // Extract description after the dash: "# module-name - Description". The name may carry
                // its @suffix (tester@dev); @boilerplate/tooling/check-module-md-headings.mjs enforces the shape.
                const match = line.match(/^#\s+\S+\s+-\s+(.+)$/);
                if (match) {
                    description = match[1];
                }
                startIndex = i + 1;
            }
            break;
        }

        // Get remaining content and demote headings
        const remainingContent = lines.slice(startIndex).join("\n");
        const demotedContent = demoteHeadings(remainingContent);

        return { description, content: demotedContent };
    }

    // Process a single module, returning hierarchical content
    async function processModule(module) {
        const context = ß.ModuleManager.getModuleContext(module);
        const baseDir = path.join(context.repository, context.collection, module);
        const files = await getModuleFiles(baseDir);

        let text = "";
        let moduleDescription = "";

        // First include files from include list (module.md, etc.)
        for (const file of files.filter(fullPath => include.includes(path.basename(fullPath)))) {
            const rawContent = await fs.readFile(file, "UTF8");
            const { description, content } = processModuleMdContent(rawContent);
            if (description && !moduleDescription) {
                moduleDescription = description;
            }
            text += content;
            text += getLinkToSource(file);
        }

        // Generate files table
        text += await generateFilesTable(files, baseDir);

        // Generate npm packages section
        text += await generateNpmSection(baseDir);

        // Then extract @DOC comments from .mjs files
        for (const file of files) {
            const docContent = await extractDocFromFile(file);
            if (docContent) {
                text += docContent;
            }
        }

        if (text.trim().length === 0) return null;
        return { content: text, description: moduleDescription };
    }

    // Group modules by their collection
    function getModulesByCollection() {
        const collections = new Map();
        for (const module of ß.ModuleManager.listModules()) {
            const context = ß.ModuleManager.getModuleContext(module);
            const key = path.join(context.repository, context.collection);
            if (!collections.has(key)) {
                collections.set(key, {
                    repository: context.repository,
                    collection: context.collection,
                    modules: []
                });
            }
            collections.get(key).modules.push(module);
        }
        return Array.from(collections.values());
    }

    // Process boilerplate as a special "collection"
    async function processBoilerplate() {
        const baseDir = path.join(ß.CWD, "@boilerplate");
        const files = await getModuleFiles(baseDir);
        let text = "";
        for (const file of files) {
            text += await extractDocFromFile(file);
        }
        if (!text.trim()) return "";
        return `# @boilerplate\n\n${text}\n\n`;
    }

    // Process a collection with its modules hierarchically
    async function processCollection({ repository, collection, modules }) {
        let text = "";

        // Collection heading
        text += `# Module-collection: ${collection}\n\n`;

        // Collection-level documentation.md
        const docPath = path.join(repository, collection, "documentation.md");
        try {
            const content = await fs.readFile(docPath, "UTF8");
            text += content;
            text += getLinkToSource(docPath);
        } catch (err) {
            // documentation.md doesn't exist for this collection
        }

        // Process each module in the collection
        for (const module of modules.sort()) {
            const result = await processModule(module);
            if (result) {
                // Horizontal rule separates modules
                text += `---\n\n`;
                // Module heading with description as subtitle
                text += `## Module: ${module}\n\n`;
                if (result.description) {
                    text += `**${result.description}**\n\n`;
                }
                text += result.content + "\n\n";
            }
        }

        return text;
    }

    // Generate table of contents
    function generateTOC(collections) {
        let toc = "# Table of Contents\n\n";

        toc += "- [@boilerplate](#boilerplate)\n";

        for (const { collection, modules } of collections) {
            const anchor = `module-collection-${collection}`.replace(/@/g, "").replace(/[^a-z0-9-]/gi, "-").toLowerCase();
            toc += `- [${collection}](#${anchor})\n`;
            for (const module of modules.sort()) {
                const anchor = `module-${module}`.replace(/[^a-z0-9-]/gi, "-").toLowerCase();
                toc += `  - [${module}](#${anchor})\n`;
            }
        }

        return toc + "\n---\n\n";
    }

    // Generate compact index for quick lookup
    async function generateCompactIndex(collections) {
        let index = "# Documentation Index\n\n";
        index += "Compact reference to all module collections and modules.\n\n";

        // Boilerplate
        index += "## @boilerplate\n\n";
        index += "Core framework. See: `@boilerplate/`\n\n";

        for (const { repository, collection, modules } of collections) {
            const collectionPath = path.join(repository, collection);
            const docPath = path.join(collectionPath, "documentation.md");
            const description = await getFirstSentence(docPath);

            index += `## ${collection}\n\n`;
            if (description) {
                index += `${description}\n\n`;
            }
            index += `Documentation: \`${collection}/documentation.md\`\n\n`;
            index += "| Module | Description | Path |\n";
            index += "|--------|-------------|------|\n";

            for (const module of modules.sort()) {
                const context = ß.ModuleManager.getModuleContext(module);
                const modulePath = path.join(context.repository, context.collection, module);
                const moduleDocPath = path.join(modulePath, "module.md");
                const moduleDesc = await getFirstSentence(moduleDocPath);
                index += `| ${module} | ${moduleDesc || "-"} | \`${collection}/${module}/module.md\` |\n`;
            }

            index += "\n";
        }

        return index;
    }

    async function generateDoc() {
        const collections = getModulesByCollection();

        let doc = "";

        // Add table of contents first
        doc += generateTOC(collections);

        // Process boilerplate first
        doc += await processBoilerplate();

        // Process all collections with their modules
        for (const collectionData of collections) {
            doc += await processCollection(collectionData);
        }

        // Generate compact index
        const compactIndex = await generateCompactIndex(collections);

        return { doc, compactIndex };
    }

    const { doc, compactIndex } = await generateDoc();

    return { md: doc, index: compactIndex };
}
