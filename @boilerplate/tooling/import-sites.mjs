// @DOC Boot-free import-site finder of check-relative-imports.mjs: every import of a module file (written, computed import(), this.import, a written require()) with the module it reaches, or why it is unvetted.
//
// Modules and the file walk are shared with check-include-imports.mjs and the allow-list checks (through
// check-relative-imports.mjs, which re-exports walk, moduleOf and findViolations). The computed evaluation is
// computed-specifiers.mjs; this file decides what a site is, which sites a reviewed tag covers and what is a
// violation; check-relative-imports.mjs judges the found sites against its allow-lists and prints the verdict.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { constantsOf, piecesOf, reachOf } from "./computed-specifiers.mjs";
import { standaloneTag, isCoreTarget } from "./relative-imports-standalone.mjs";

const SUFFIXES = ["general", "loaders", "modules"];
const SOURCE_NODES = new Set(["ImportDeclaration", "ExportAllDeclaration", "ExportNamedDeclaration", "ImportExpression"]);
// The sources of a module that can import: a .vue file through its <script> blocks.
const EXTENSIONS = [".mjs", ".js", ".cjs", ".vue"];
const SCRIPT = /(<script\b[^>]*>)([\s\S]*?)<\/script>/g;
const REVIEWED = /^\s*@import-reviewed\b(.*)$/;
// Not module code: a tool is imported from the project root (@boilerplate/documentation.md, § Developer Tooling).
const TOOLING = "@boilerplate/tooling/";

function isCollection(name) {
    return SUFFIXES.some((suffix) => name.endsWith("-" + suffix));
}

// "<collection>/<module>" for a root-relative path inside a module, else null.
export function moduleOf(rel) {
    const parts = rel.split("/");
    return parts.length > 2 && isCollection(parts[0]) ? parts[0] + "/" + parts[1] : null;
}

// Symlinked directories are followed, as the boot follows them; the realpath set stops a link cycle.
// node_modules/ is never walked: it holds installed dependencies, not module source.
export function walk(dir, out, seen, extensions = [".mjs"]) {
    let real;
    try {
        real = fs.realpathSync(dir);
    } catch {
        return;
    }
    if (seen.has(real)) return;
    seen.add(real);
    for (const name of fs.readdirSync(dir).sort()) {
        if (name === "node_modules") continue;
        const full = path.join(dir, name);
        let stats;
        try {
            stats = fs.statSync(full);
        } catch {
            continue;
        }
        if (stats.isDirectory()) walk(full, out, seen, extensions);
        else if (stats.isFile() && extensions.some((extension) => name.endsWith(extension))) out.push(full);
    }
}

// Node's own test (isRelativeSpecifier in its ESM resolver): ".", "..", "./…" and "../…" are resolved
// against the importing file; anything else is bare, absolute or a URL.
export function isRelative(specifier) {
    return specifier === "." || specifier === ".." || specifier.startsWith("./") || specifier.startsWith("../");
}

// An absolute path or a file: URL. It names one machine's directory, so it is refused into the own module too.
export function isAbsolute(specifier) {
    return specifier.startsWith("/") || /^file:/i.test(specifier);
}

// Root-relative target path, or null when Node could not turn the URL back into a file path either.
export function resolveTarget(root, file, specifier) {
    try {
        return path
            .relative(root, fileURLToPath(new URL(specifier, pathToFileURL(file))))
            .split(path.sep)
            .join("/");
    } catch {
        return null;
    }
}

// The statically known name of a key or a string argument, else null: an identifier key, a string literal, or a
// template literal without expressions, so `x.import`, `x["import"]` and `` x[`import`] `` read the same.
function staticName(node, computed = true) {
    if (!node) return null;
    if (!computed && node.type === "Identifier") return node.name;
    if (node.type === "Literal" && typeof node.value === "string") return node.value;
    if (node.type === "TemplateLiteral" && node.expressions.length === 0) return node.quasis[0].value.cooked;
    return null;
}

// A call of a statically named `import` member on any receiver: `x.import(…)`, `x["import"](…)`.
export function isImportCall(node) {
    return node.type === "CallExpression" && node.callee.type === "MemberExpression" && staticName(node.callee.property, node.callee.computed) === "import";
}

// The first line where the file gives some object its own `import`, or null. Decision: judged per file, not
// per call, because without scope analysis it cannot be shown which `this` a this.import call is bound to.
export function overrideLine(parser, ast) {
    let line = null;
    parser.walk.full(ast, (node) => {
        const keyed = ["Property", "MethodDefinition", "PropertyDefinition"].includes(node.type) && staticName(node.key, node.computed) === "import";
        const assigned = node.type === "AssignmentExpression" && node.left.type === "MemberExpression" && staticName(node.left.property, node.left.computed) === "import";
        // Object.defineProperty(ctx, "import", descriptor) and Reflect.defineProperty: no import-keyed Property node.
        const defined =
            node.type === "CallExpression" &&
            node.callee.type === "MemberExpression" &&
            staticName(node.callee.property, node.callee.computed) === "defineProperty" &&
            staticName(node.arguments[1]) === "import";
        if ((keyed || assigned || defined) && (line === null || node.loc.start.line < line)) line = node.loc.start.line;
    });
    return line;
}

// this.import(<value>) is joined to the module root, as core/module-manager.mjs does.
function thisImportReach(root, rel, pieces, file) {
    const head = path.join(root, moduleOf(rel)) + "/";
    return reachOf(typeof pieces[0] === "string" ? [head + pieces[0], ...pieces.slice(1)] : [head, ...pieces], root, file);
}

// The functions of a file that load by path as require() does: name -> whether they resolve against the file itself.
// `require` is CommonJS's own; the others are bound to createRequire(<base>).
const isCreateRequire = (node) => node?.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === "createRequire";

function requireNames(parser, ast, text) {
    const names = new Map([["require", true]]);
    parser.walk.full(ast, (node) => {
        if (node.type === "VariableDeclarator" && node.id.type === "Identifier" && isCreateRequire(node.init)) names.set(node.id.name, text(node.init.arguments[0]) === "import.meta.url");
    });
    return names;
}

// { sites, snippet, refused } of one module file. A site is { line, kind: literal|computed|this-import, specifier
// (literal), form (source text), reach, unvetted (why, or null), reviewed (reason, or null) }. snippet: the
// file has a top-level return, so only an eval loader can run it (a function body, D250 migration/script).
// refused: `// @import-reviewed` tags that do not hold. Throws the parser's SyntaxError.
export function importSites(parser, root, file, rel, source) {
    const comments = [];
    const options = { ecmaVersion: "latest", sourceType: "module", locations: true, allowHashBang: true, allowAwaitOutsideFunction: true, allowReturnOutsideFunction: true };
    const ast = parser.parse(source, { ...options, onComment: (block, text, start, end, from) => block || comments.push({ text, start, line: from.line }) });
    const constants = constantsOf(parser, ast);
    const overridden = overrideLine(parser, ast);
    const sites = [];
    const text = (node) => source.slice(node.start, node.end).replace(/\s+/g, " ");
    const requires = requireNames(parser, ast, text);
    parser.walk.full(ast, (node) => {
        const line = node.loc.start.line;
        if (node.type === "CallExpression" && (requires.has(node.callee.name) || isCreateRequire(node.callee))) {
            // A package name is no path, and a computed value is not read here (check-relative-imports.mjs names the limit).
            const specifier = staticName(node.arguments[0]);
            if (specifier === null || !(isRelative(specifier) || isAbsolute(specifier))) return;
            const ownBase = isCreateRequire(node.callee) ? text(node.callee.arguments[0]) === "import.meta.url" : requires.get(node.callee.name);
            if (ownBase || isAbsolute(specifier)) sites.push({ line, kind: "literal", specifier, unvetted: null });
            else sites.push({ line, kind: "computed", form: text(node), reach: null, unvetted: "a relative require() whose createRequire base is not import.meta.url" });
            return;
        }
        if (SOURCE_NODES.has(node.type) && node.source) {
            if (node.source.type === "Literal" && typeof node.source.value === "string") sites.push({ line, kind: "literal", specifier: node.source.value, unvetted: null });
            else if (node.type === "ImportExpression") {
                const reach = reachOf(piecesOf(node.source, file, constants), root, file);
                sites.push({ line, kind: "computed", form: text(node), reach, unvetted: reach.unresolved ? "its specifier cannot be resolved statically" : null });
            }
            return;
        }
        if (!isImportCall(node) || node.arguments.length === 0) return;
        const site = { line, kind: "this-import", form: text(node), reach: null, unvetted: null };
        if (node.callee.object.type !== "ThisExpression") site.unvetted = "an import() on a receiver other than this: which module it joins to cannot be read";
        else if (overridden !== null) site.unvetted = "the file overrides a context's import (line " + overridden + "), so this.import is not the module's own";
        else {
            site.reach = thisImportReach(root, rel, piecesOf(node.arguments[0], file, constants), file);
            if (site.reach.unresolved) site.unvetted = "its value cannot be resolved statically";
        }
        sites.push(site);
    });
    const refused = [];
    for (const comment of comments) {
        const match = REVIEWED.exec(comment.text);
        if (match === null) continue;
        const trailing = source.slice(source.lastIndexOf("\n", comment.start - 1) + 1, comment.start).trim() !== "";
        const target = trailing ? comment.line : comment.line + 1;
        const reason = match[1].trim();
        const onLine = sites.filter((site) => site.line === target && site.kind !== "literal");
        const open = onLine.filter((site) => site.unvetted !== null);
        if (reason === "") refused.push({ line: comment.line, why: "the tag needs a reason" });
        else if (onLine.length === 0) refused.push({ line: comment.line, why: "no computed import or .import() call on line " + target });
        else if (open.length === 0) refused.push({ line: comment.line, why: "line " + target + " resolves: a resolved import is fixed, not annotated" });
        else for (const site of open) site.reviewed = reason;
    }
    return { sites, snippet: ast.body.some((statement) => statement.type === "ReturnStatement"), refused };
}

// importSites of a whole file; of a .vue file, of each <script> block with the lines of the file.
function fileSites(parser, root, file, rel, source) {
    if (!file.endsWith(".vue")) return importSites(parser, root, file, rel, source);
    const all = { sites: [], snippet: false, refused: [] };
    for (const match of source.matchAll(SCRIPT)) {
        const offset = source.slice(0, match.index + match[1].length).split("\n").length - 1;
        const { sites, refused } = importSites(parser, root, file, rel, match[2]);
        const moved = (item) => ({ ...item, line: item.line + offset });
        all.sites.push(...sites.map(moved));
        all.refused.push(...refused.map(moved));
    }
    return all;
}

// Every import site of the tree's module files, judged for check-relative-imports.mjs: written relative violations
// (matched against its first list only), computed violations and unvetted sites (its computed list), reviewed
// sites, standalone core imports, refused tags and eval snippet directories.
export function findViolations(parser, root) {
    const files = [];
    const seen = new Set();
    for (const name of fs.readdirSync(root).sort()) {
        if (isCollection(name)) walk(path.join(root, name), files, seen, EXTENSIONS);
    }
    const found = { violations: [], computed: [], unvetted: [], reviewed: [], failures: [], standalone: [], refused: [], tags: [], snippets: new Map() };
    for (const file of files) {
        const rel = path.relative(root, file).split(path.sep).join("/");
        const own = moduleOf(rel);
        if (own === null) continue;
        let source, sites, snippet, refused;
        try {
            source = fs.readFileSync(file, "utf8");
            ({ sites, snippet, refused } = fileSites(parser, root, file, rel, source));
        } catch (error) {
            found.failures.push(rel + ": " + error.message);
            continue;
        }
        if (snippet) found.snippets.set(path.posix.dirname(rel), (found.snippets.get(path.posix.dirname(rel)) ?? 0) + 1);
        for (const tag of refused) found.tags.push({ rel, ...tag });
        const { tagged, reason, refusal } = standaloneTag(rel, source);
        if (refusal !== null) found.refused.push({ rel, why: refusal });
        for (const site of sites) {
            const { line, kind, form } = site;
            if (site.unvetted !== null) {
                const entry = { rel, line, form, why: site.unvetted, key: rel + " unvetted " + form, reviewed: site.reviewed };
                (site.reviewed ? found.reviewed : found.unvetted).push(entry);
                continue;
            }
            if (kind !== "literal" && (site.reach.bare !== undefined || site.reach.module === own || site.reach.target.startsWith(TOOLING))) continue;
            const absolute = kind === "literal" && isAbsolute(site.specifier);
            if (kind === "literal" && !absolute && !isRelative(site.specifier)) continue;
            const target = kind === "literal" ? resolveTarget(root, file, site.specifier) : site.reach.target;
            const reached = kind === "literal" ? (target === null ? null : moduleOf(target)) : site.reach.module;
            if (kind === "literal" && !absolute && reached === own) continue;
            const specifier = kind === "literal" ? site.specifier : form;
            if (tagged && !absolute && refusal === null && isCoreTarget(target)) found.standalone.push({ rel, line, specifier, reason });
            else if (kind === "literal") found.violations.push({ rel, line, specifier, own, absolute, reached: reached ?? target ?? "an unresolvable URL", key: rel + " " + specifier });
            else found.computed.push({ rel, line, specifier, own, reached: reached ?? target, key: rel + " " + (kind === "computed" ? "import(" : "this.import(") + target + ")" });
        }
    }
    return { files: files.length, ...found };
}
