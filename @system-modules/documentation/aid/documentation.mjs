// @DOC Mega-tool for system documentation operations
export const description = "System documentation: browse the module-doc index, read one module's doc by path, or read the framework changelog. Default (getDocumentation, no path) returns the compact INDEX — do NOT fetch the full concatenation unless you truly need it (it is ~1.6M characters).";
export const category = "system";
// Who may use this aid over MCP (@boilerplate-loaders/aid/include/permission.mjs).
export const permission = ["developer", "database-administration"];

export const inputSchema = {
    type: "object",
    properties: {
        operation: {
            type: "string",
            enum: ["getDocumentation", "getChangelog"],
            description: "getDocumentation — by default returns the compact documentation INDEX (every module + a one-line description + its module.md Path). Pass `path` to read ONE doc file (a Path from the index, e.g. \"@database-modules/database/module.md\"). Pass `full:true` only to dump the entire concatenated documentation (~1.6M chars — usually too large). getChangelog — the framework changelog (@boilerplate/documentation/changelog/, newest first).",
        },
        path: {
            type: "string",
            description: "getDocumentation: a repo-relative .md doc path to read (a Path value from the index table), e.g. \"@database-modules/database/module.md\" or \"@database-modules/documentation.md\". Returns just that file.",
        },
        full: {
            type: "boolean",
            description: "getDocumentation: set true to return the ENTIRE concatenated documentation instead of the index. Very large (~1.6M chars) — prefer `path` for a specific module.",
        },
        lang: {
            type: "string",
            description: "Language code for the `full:true` extraction (default: system default language).",
        },
    },
    required: ["operation"],
};

// --- Operation handlers ---

function getDocumentation($function) {
    const { lang, path: docPath, full } = $function.parameters || {};
    return {
        output: async () => {
            try {
                const { promises: fs } = await import("fs");
                const nodePath = await import("path");

                // (a) Scoped read of ONE doc file (a Path from the index).
                if (docPath) {
                    const rel = String(docPath).replace(/^\/+/, "");
                    if (!rel.endsWith(".md")) return { success: false, error: "path must be a .md documentation file (a Path value from the index)" };
                    const abs = nodePath.resolve(ß.CWD, rel);
                    if (abs !== ß.CWD && !abs.startsWith(ß.CWD + nodePath.sep)) return { success: false, error: "path escapes the project root" };
                    if (abs.split(nodePath.sep).includes("node_modules")) return { success: false, error: "node_modules is not readable" };
                    try {
                        const content = await fs.readFile(abs, "UTF8");
                        return { success: true, path: rel, content };
                    } catch {
                        return { success: false, error: "doc not found: " + rel + " — use the index (getDocumentation with no path) to find valid Paths." };
                    }
                }

                // (b) The ENTIRE concatenation — opt-in, very large.
                if (full === true) {
                    const result = await ß.ModuleManager.getModuleContext("documentation").run.extractDocumentation({ lang });
                    return { success: true, documentation: result.md, index: result.index };
                }

                // (c) DEFAULT — the compact INDEX (every module + description + its module.md Path).
                const index = await fs.readFile(nodePath.join(ß.RUNTIME.documentation, "documentation.md"), "UTF8");
                return {
                    success: true,
                    index,
                    hint: "This is the documentation INDEX. To read one module's full doc, call getDocumentation with { path: \"<a Path from a table>\" } — e.g. \"@database-modules/database/module.md\". Use { full: true } only if you genuinely need the entire concatenation.",
                };
            } catch (err) {
                return { success: false, error: `Failed to get documentation: ${err.message}` };
            }
        },
    };
}

function getChangelog($function) {
    return {
        output: async () => {
            try {
                const path = await import("node:path");
                const { readChangelog } = await import("../include/changelogText.mjs");
                const content = await readChangelog(path.join(ß.RUNTIME.frameworkDocumentation, "changelog"));

                return { success: true, changelog: content };
            } catch (err) {
                return { success: false, error: `Failed to read changelog: ${err.message}` };
            }
        },
    };
}

const operations = { getDocumentation, getChangelog };

export default async function documentation($function) {
    const op = $function?.parameters?.operation;
    if (operations[op]) return operations[op].call(this, $function);
    return { output: () => ({ error: "INVALID_OPERATION", valid: Object.keys(operations) }) };
}
