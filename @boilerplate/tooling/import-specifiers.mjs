// @DOC Boot-free import-specifier extraction: the string-literal specifiers of static import, export … from and import() in one ES module, read from its AST.

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

// The framework's own acorn (@boilerplate-general/acorn) is installed by
// dependencies.mjs on a deployment, never in the source container, where this
// check has to run. Node ships the same acorn for its REPL, reachable only with
// --expose-internals; that path is Node-internal and may move between majors,
// so it is the fallback, not the first choice.
const FRAMEWORK_ACORN = path.join(path.dirname(fs.realpathSync(fileURLToPath(import.meta.url))), "../../@boilerplate-general/acorn/package.json");
const NODE_ACORN = "internal/deps/acorn/acorn/dist/acorn";
const NODE_WALK = "internal/deps/acorn/acorn-walk/dist/walk";

// Returns { parse, walk }, or null when only Node's bundled acorn exists and
// this process was started without --expose-internals: the caller re-executes.
export function loadParser() {
    try {
        const require = createRequire(FRAMEWORK_ACORN);
        return { parse: require("acorn").parse, walk: require("acorn-walk"), identity: () => [require.resolve("acorn"), require.resolve("acorn-walk")] };
    } catch {
        if (!process.execArgv.includes("--expose-internals")) return null;
        const require = createRequire(import.meta.url);
        return { parse: require(NODE_ACORN).parse, walk: require(NODE_WALK), identity: () => [] };
    }
}

const SOURCE_NODES = new Set(["ImportDeclaration", "ExportAllDeclaration", "ExportNamedDeclaration", "ImportExpression"]);

// Only a plain string literal counts here; a template literal without
// expressions is not a Literal node and is skipped with the computed ones.
// Computed import() and this.import sites are found and judged by
// import-sites.mjs for check-relative-imports.mjs. Throws the parser's SyntaxError.
// A top-level return is accepted: some .mjs files are function bodies run through
// an eval loader (D250 migration/script), and refusing them left the whole tree
// unvetted. Imports are found the same way in either form.
export function importSpecifiers(parser, source) {
    const ast = parser.parse(source, { ecmaVersion: "latest", sourceType: "module", locations: true, allowHashBang: true, allowReturnOutsideFunction: true });
    const found = [];
    parser.walk.full(ast, (node) => {
        if (!SOURCE_NODES.has(node.type) || !node.source) return;
        if (node.source.type !== "Literal" || typeof node.source.value !== "string") return;
        found.push({ specifier: node.source.value, line: node.loc.start.line });
    });
    return found;
}
