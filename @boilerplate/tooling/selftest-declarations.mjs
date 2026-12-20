// @DOC Reads what a selftest file and a module's selftest.json declare without importing them, as the selftest loader records it, and names what only a run can tell.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isReassigned, targetNames } from "./check-selftest-exports.mjs";
import { FUNCTIONS, literalValue } from "./selftest-discovery.mjs";

// What the runner records for a declaration that is not a non-empty string (@boilerplate-loaders/selftest/include/load.mjs):
// it drops a bad `isolated` or `once` and counts every other one.
const NO_REASON = "(no reason given)";
const BAD_VALUE = {
    serial: NO_REASON,
    isolated: false,
    benchmark: NO_REASON,
    heavy: NO_REASON,
    external: "(no need given)",
    once: false,
    treeWide: "(no scope given)",
    ownDriveOnly: NO_REASON,
};
const FLAG_EXPORTS = new Set(["system", "destructive", ...Object.keys(BAD_VALUE)]);

const VALUES = new Set(["Literal", "TemplateLiteral", "ObjectExpression", "ArrayExpression", "BinaryExpression", "UnaryExpression", "UpdateExpression"]);
const isFunction = (node) => FUNCTIONS.has(node?.type) || node?.type === "ClassDeclaration" || node?.type === "ClassExpression";

// Why the loader does not, or may not, register this file (include/load.mjs, importTest: the default export must be a
// function), or null when it does. A local name is followed to its one declaration; anything further needs a run.
function refusedDefault(parser, ast) {
    const NOT_A_TEST = "has a default export that is not a function";
    const UNDECIDED = "has a default export that cannot be read without running it";
    let node = null;
    for (const stmt of ast.body) {
        if (stmt.type === "ExportDefaultDeclaration") node = stmt.declaration;
        const named = stmt.specifiers?.find((s) => s.type === "ExportSpecifier" && (s.exported.name ?? s.exported.value) === "default");
        if (named && stmt.source) return UNDECIDED;
        if (named) node = named.local;
    }
    if (node === null) return "has no default export";
    const name = node.type === "Identifier" ? node.name : node.id?.name;
    if (name && isReassigned(parser, ast, name)) return UNDECIDED;
    if (node.type === "Identifier") {
        const declarations = ast.body.map((stmt) => (stmt.type === "ExportNamedDeclaration" ? stmt.declaration : stmt));
        const bound = declarations.flatMap((d) => (d?.type === "VariableDeclaration" ? d.declarations : d ? [d] : [])).filter((d) => d.id?.name === name);
        node = bound.length === 1 ? (bound[0].type === "VariableDeclarator" ? bound[0].init : bound[0]) : null;
    }
    return isFunction(node) ? null : VALUES.has(node?.type) ? NOT_A_TEST : UNDECIDED;
}

// Whether a relative import names a file. Node refuses a specifier that is no valid URL path, so that names none.
function resolves(specifier, url) {
    try {
        return fs.statSync(fileURLToPath(new URL(specifier, url))).isFile();
    } catch {
        return false;
    }
}

// Fills `meta` with what the parsed file declares.
function readDeclarations(parser, ast, file, meta) {
    meta.refused = refusedDefault(parser, ast);
    const unresolved = new Set();
    const url = pathToFileURL(fs.realpathSync(file)); // Node resolves an import from the real path
    const declare = (name, val) => {
        if (name === "system" || name === "destructive") meta[name] = val === true;
        else if (val !== undefined) meta[name] = typeof val === "string" && val.trim() ? val.trim() : BAD_VALUE[name];
    };
    for (const stmt of ast.body) {
        const imported = stmt.source?.value;
        // The runner registers a file that fails to import as a failing test without declarations.
        if (/^\.\.?\//.test(imported) && !resolves(imported, url)) unresolved.add("imports " + imported + ", which does not resolve to a file, so its declarations");
        if (stmt.type === "ExportAllDeclaration" && !stmt.exported) unresolved.add("re-exports every name of " + stmt.source.value + ", which");
        if (stmt.type !== "ExportNamedDeclaration" && stmt.type !== "ExportAllDeclaration") continue;
        const { specifiers = [stmt], declaration } = stmt;
        const flags = specifiers.map(({ exported }) => exported?.name ?? exported?.value);
        for (const decl of declaration?.declarations ?? []) {
            // Only a constant with a plain name has the value that stands here.
            let known = declaration.kind === "const" && decl.id.type === "Identifier";
            const val = known && FLAG_EXPORTS.has(decl.id.name) ? literalValue(decl.init, { unresolved: () => (known = false) }) : undefined;
            if (known) declare(decl.id.name, val);
            else flags.push(...targetNames(decl.id, []));
        }
        // A function or class keeps its value only while nothing assigns to its name.
        const named = declaration?.id?.name;
        if (FLAG_EXPORTS.has(named) && isReassigned(parser, ast, named)) flags.push(named);
        else if (FLAG_EXPORTS.has(named)) declare(named, declaration);
        for (const name of flags) if (FLAG_EXPORTS.has(name)) unresolved.add("declares `" + name + "` with a value that");
    }
    meta.unresolved = [...unresolved].map((what) => what + " cannot be read without running it");
}

// Extracts exported selftest declarations (`export const heavy = ...`, etc.) without importing the test file.
export function scanTestExports(parser, file) {
    const meta = {
        system: false,
        destructive: false,
        serial: false,
        isolated: false,
        benchmark: false,
        heavy: false,
        external: false,
        once: false,
        treeWide: false,
        ownDriveOnly: false,
        refused: null, // why the loader does not, or may not, register the file
        unresolved: [], // what only the running module knows of its declarations
        parseError: null,
    };
    let source;
    try {
        source = fs.readFileSync(file, "utf8");
    } catch (err) {
        meta.parseError = "read failed: " + err.message;
        return meta;
    }
    let ast;
    try {
        ast = parser.parse(source, { ecmaVersion: "latest", sourceType: "module", allowHashBang: true });
    } catch (err) {
        meta.parseError = "parse failed: " + err.message;
        return meta;
    }
    try {
        readDeclarations(parser, ast, file, meta);
    } catch (err) {
        // One file that cannot be analysed is one named entry, never the end of the whole inventory.
        meta.unresolved = ["has declarations that cannot be read: " + err.message];
    }
    return meta;
}

export function readSerialModule(moduleDir) {
    const file = path.join(moduleDir, "selftest.json");
    if (!fs.existsSync(file)) return false;
    try {
        const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
        return typeof parsed?.serial === "string" && parsed.serial.trim() ? parsed.serial.trim() : NO_REASON;
    } catch {
        return NO_REASON;
    }
}
