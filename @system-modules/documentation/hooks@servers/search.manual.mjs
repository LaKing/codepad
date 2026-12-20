// @DOC Search hook — searches manual pages across all languages; hits only for languages with a stored manual
import { promises as fs } from "fs";
import path from "path";
import { hasManual } from "../include/manualStore.mjs";

// Build the manual index at module load time — maps file paths to { heading, body, lang, source }
let manualSections = null;

async function buildIndex(budget = { expired: () => false }) {
    const sections = [];
    const languages = Object.keys(ß.LANGUAGES);

    // Collect all manual.{lang}.md files from module collections and modules
    const dirs = [ß.RUNTIME.frameworkDocumentation];

    const entries = await fs.readdir(ß.CWD, { withFileTypes: true });
    for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        if (!entry.name.endsWith("-modules") && !entry.name.endsWith("-loaders") && entry.name !== "@boilerplate") continue;
        const collectionDir = path.join(ß.CWD, entry.name);
        dirs.push(collectionDir);
        try {
            const modules = await fs.readdir(collectionDir, { withFileTypes: true });
            for (const mod of modules) {
                if (!mod.isDirectory()) continue;
                if (mod.name === "node_modules") continue;
                dirs.push(path.join(collectionDir, mod.name));
            }
        } catch (e) {
            void e;
        }
    }

    for (const dir of dirs) {
        if (budget.expired()) return sections;
        for (const lang of languages) {
            const filePath = path.join(dir, `manual.${lang}.md`);
            try {
                const content = await fs.readFile(filePath, "utf8");
                if (!content.trim()) continue;

                // Extract heading from first markdown heading line
                const headingMatch = content.match(/^#{1,4}\s+(.+)$/m);
                const heading = headingMatch ? headingMatch[1].trim() : path.basename(dir);

                sections.push({
                    heading,
                    body: content,
                    lang,
                    source: path.basename(dir),
                });
            } catch (e) {
                void e;
            }
        }
    }

    return sections;
}

// B1-Search: accepts the optional SECOND argument (`{ budget, ... }`). Two interruption points
// matter here — the FIRST-CALL index build (a readdir per module collection plus a read of every
// manual.{lang}.md) and the scan loop, which lowercases whole manual bodies. Both check the budget
// between units of work, so a run whose caller has gone away stops instead of finishing.
// @hook-optional(search) only applications with a search module invoke this hook
export default async function ({ searchterm }, options = {}) {
    const budget = options.budget || { expired: () => false };
    if (budget.expired()) return {};
    // Every hit links to /manual-<lang>.html, which exists only after a full production release stored it: checked per
    // search (one stat per language), so hits appear with the release and need no restart.
    const stored = new Set(Object.keys(ß.LANGUAGES).filter((lang) => hasManual(this.manualDirectory, lang)));
    if (stored.size === 0) return {};

    if (!manualSections) {
        const built = await buildIndex(budget);
        // A build interrupted by the budget must NOT be cached as the permanent index.
        if (budget.expired()) return {};
        manualSections = built;
    }

    const term = searchterm.toLowerCase();
    const items = [];
    const seen = new Set();

    for (const section of manualSections) {
        if (budget.expired()) return {};
        if (!stored.has(section.lang)) continue;
        if (!section.body.toLowerCase().includes(term)) continue;

        // Deduplicate by source+lang so the same module doesn't appear multiple times
        const key = section.source + ":" + section.lang;
        if (seen.has(key)) continue;
        seen.add(key);

        items.push({
            _id: key,
            title: section.heading,
            subtitle: ß.LANGUAGES[section.lang] || section.lang,
            link: "/manual-" + section.lang + ".html",
            icon: "mdi-book-open-page-variant-outline",
        });
    }

    if (items.length === 0) return {};

    return {
        manual: {
            title: "¤¤&en Manual ¤¤&hu Kézikönyv ¤¤",
            icon: "mdi-lifebuoy",
            items,
        },
    };
}
