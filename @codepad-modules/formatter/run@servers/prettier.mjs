// @DOC RPC handler to format code using Prettier - supports JS/TS/Vue/HTML/CSS/JSON/YAML/Markdown/GraphQL/Svelte
// Returns { content } on success or { mistakes } on parse errors; uses 4-space tabs, 180 char width
import * as path from "path";
import * as prettier from "prettier";

const extensionParsers = {
    js: "babel",
    mjs: "babel",
    cjs: "babel",
    jsx: "babel",
    ts: "typescript",
    tsx: "typescript",
    vue: "vue", // Vue SFC parser
    html: "html",
    css: "css", // actually uses the PostCSS parser
    scss: "scss", // PostCSS too
    less: "less", // PostCSS too
    json: "json",
    yaml: "yaml",
    yml: "yaml",
    graphql: "graphql",
    gql: "graphql",
    md: "markdown",
    markdown: "markdown",
    // Svelte support comes from prettier-plugin-svelte
    svelte: "svelte",
};

const extensions = Object.keys(extensionParsers);

export default async function ({ filepath, content }) {
    const ext = path.extname(filepath).substring(1);
    if (!extensions.includes(ext)) return null;

    const options = {
        tabWidth: 4,
        semi: true,
        //filepath: "none.mjs",
        jsxBracketSameLine: true,
        printWidth: 180,
        proseWrap: "never",
        parser: extensionParsers[ext],
    };

    try {
        content = await prettier.format(content, options);
    } catch (mistakes) {
        return { mistakes };
    }

    return { content };
}
