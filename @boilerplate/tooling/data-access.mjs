// @DOC The data that one parsed file reads: the collections it opens in any call form, the files it names beside itself, and the first expression that hides what else it can read.
//
// contract-sites.mjs scanAst calls scanDataAccess() with the parsed tree; selftest-resource-readers.mjs uses the result.
// The dbSites of format-sites.mjs stay separate: the format contract counts only their exact call form.
// opaque is a closed rule: everything that is not listed here as harmless hides a read. So a file with opaque null reads
// only its collections, its fileRefs and what its imports and wired functions read. selftest-resource-readers.mjs also
// asks for a graph edge of each import and each wired function: what is harmless here must be followed there.
import { READS, WRITES } from "./format-sites.mjs";

const SAFE_PACKAGES = /^(node:)?(assert(\/strict)?|path|url|util|crypto|events|buffer|timers(\/promises)?|perf_hooks)$/;
const FS_PACKAGES = /^(node:)?fs(\/promises)?$/;
// Names without access to ß, to a module or to the process.
const SAFE_GLOBALS = new Set(
    (
        "undefined NaN Infinity Object Array JSON Math Number String Boolean Map Set WeakMap WeakSet Promise Error TypeError RangeError SyntaxError AggregateError RegExp " +
        "Date Symbol BigInt URL URLSearchParams Buffer Uint8Array TextEncoder TextDecoder console isNaN isFinite parseInt parseFloat structuredClone setTimeout clearTimeout " +
        "setInterval clearInterval setImmediate queueMicrotask encodeURIComponent decodeURIComponent performance"
    ).split(" "),
);
const LOGGERS = ["log", "msg", "ntc", "err", "message", "notice", "error"];
const SAFE_SIGMA = new Set(["CWD", "DEV", "PROD", "THREAD", "STARTER", "DEFAULT_DATABASE", "isArray", ...LOGGERS]);
// The services that only open a database: ß.database and the patterns of the framework. Another service is code.
const HANDLES = new Set(["database", "basedata", "calculation", "catalog", "conversations", "datapoints", "timeseries"]);
// aggregate() and query() can name further collections in their argument.
const PLAIN_READS = new Set([...READS].filter((name) => name !== "aggregate" && name !== "query"));
// The aggregation stages that name a further collection, and the fields that hold its name.
const STAGES = new Map(Object.entries({ $lookup: "reader", $graphLookup: "reader", $unionWith: "reader", $out: "writer", $merge: "writer" }));
const STAGE_FIELDS = new Set(["from", "coll", "into"]);

const keyName = (node) => (node?.type !== "Property" || node.computed ? null : (node.key.name ?? node.key.value));
const isIdent = (node, name) => node?.type === "Identifier" && node.name === name;
// A URL decodes or drops the excluded characters, so the text is then not the name of the file.
const relative = (text) => typeof text === "string" && /^\.\.?\/[^%?#\\\s]*$/.test(text);

// Every name the file declares, and the value of each name that is one single `const`.
function declarations(parser, ast) {
    const names = new Map();
    const constants = new Map();
    const fsNames = new Set();
    const declare = (name) => names.set(name, (names.get(name) ?? 0) + 1);
    parser.walk.full(ast, (node, _state, type) => {
        if (type === "VariablePattern") declare(node.name);
        if (node.type === "VariableDeclaration" && node.kind === "const")
            for (const { id, init } of node.declarations) if (id.type === "Identifier" && init) constants.set(id.name, init);
        if (node.type !== "ImportDeclaration") return;
        for (const { local } of node.specifiers) {
            declare(local.name);
            if (FS_PACKAGES.test(node.source.value)) fsNames.add(local.name);
        }
    });
    return { names, fsNames, constant: (node) => (node?.type === "Identifier" && names.get(node.name) === 1 && constants.get(node.name)) || node };
}

export function scanDataAccess(parser, ast, out) {
    const access = { collections: [], fileRefs: [], fileNames: [], imports: [], opaque: null };
    out.dataAccess = access;
    const { names, fsNames, constant } = declarations(parser, ast);
    const text = (given) => {
        const node = constant(given);
        if (node?.type === "TemplateLiteral" && node.expressions.length === 0) return node.quasis[0].value.cooked;
        return node?.type === "Literal" && typeof node.value === "string" ? node.value : null;
    };
    const member = (node) => (node?.type !== "MemberExpression" ? null : node.computed ? text(node.property) : node.property.name);
    const hide = (what, node) => (access.opaque ??= what + " in line " + node.loc.start.line);
    const isModuleUrl = (node) => member(node) === "url" && node.object.type === "MetaProperty";
    // The "./file" of new URL("./file", import.meta.url), also of fileURLToPath() of it or through a constant, or null.
    const fileRef = (given) => {
        const node = constant(given);
        if (node?.type === "CallExpression" && isIdent(node.callee, "fileURLToPath")) return fileRef(node.arguments[0]);
        if (node?.type !== "NewExpression" || !isIdent(node.callee, "URL") || !isModuleUrl(node.arguments[1])) return null;
        return relative(text(node.arguments[0])) ? text(node.arguments[0]) : null;
    };
    // ß.<pattern>("<db>"?).collection("<name>"), with literal names only.
    const isNamedHandle = ({ callee }) => {
        const database = callee.type === "MemberExpression" ? callee.object : null;
        return (
            database?.type === "CallExpression" &&
            isIdent(database.callee.object, "ß") &&
            !database.callee.computed &&
            HANDLES.has(database.callee.property.name) &&
            database.arguments.every((arg) => text(arg) !== null)
        );
    };
    const harmless = new Set(); // the ß and `this` nodes of a complete, literal read

    const scanCollection = (node, ancestors) => {
        // The driver handle is one more call: .collection("<name>")().
        const [parent, above] = [ancestors.at(-2), ancestors.at(-3)];
        const driver = parent?.type === "CallExpression" && parent.callee === node;
        const use = driver ? above : parent;
        const method = use?.type === "MemberExpression" && use.object === (driver ? parent : node) ? member(use) : null;
        const collection = text(node.arguments[0]);
        access.collections.push({ collection, side: READS.has(method) ? "reader" : WRITES.has(method) ? "writer" : "access", line: node.loc.start.line });
        if (collection !== null && PLAIN_READS.has(method) && isNamedHandle(node)) harmless.add(node.callee.object.callee.object);
    };

    const stageTarget = (value) => (value?.type === "ObjectExpression" ? stageTarget(value.properties.find((field) => STAGE_FIELDS.has(keyName(field)))?.value) : text(value));
    const roots = [];
    parser.walk.fullAncestor(ast, (node, _state, ancestors, type) => {
        const parent = ancestors.at(-2);
        const source = node.type === "ImportExpression" ? (text(node.source) ?? fileRef(node.source)) : node.source?.value;
        if (node.type === "ImportExpression" || (/^(Import|Export)\w*Declaration$/.test(node.type) && node.source)) {
            if (node.type === "ImportExpression" && relative(source)) access.imports.push(source);
            if (!relative(source) && !SAFE_PACKAGES.test(source) && !(FS_PACKAGES.test(source) && node.type === "ImportDeclaration")) hide("a package or a computed import", node);
        } else if (node.type === "MetaProperty" && node.meta.name === "import") {
            const url = ancestors.at(-3);
            if (isModuleUrl(parent) && fileRef(url) !== null) access.fileRefs.push(fileRef(url));
            else hide("import.meta", node);
        } else if (node.type === "ThisExpression") {
            const used = ancestors.at(-3);
            const wired = ["fun", "run"].includes(member(parent)) && !parent.computed && used?.type === "MemberExpression" && used.object === parent && !used.computed;
            if (!wired && !LOGGERS.includes(member(parent))) hide("a value of `this`", node);
        } else if (node.type === "CallExpression" && (member(node.callee) === "collection" || isIdent(node.callee, "collection")) && node.arguments.length > 0) {
            scanCollection(node, ancestors);
        } else if (node.type === "Literal" || node.type === "TemplateElement") {
            // No pattern with a free start: it needs quadratic time on a long text.
            const name = String(node.value?.cooked ?? node.value)
                .split("/")
                .at(-1);
            if (/\.(json|mjs)$/.test(name) && parent.source !== node) access.fileNames.push(name);
        } else if (STAGES.has(keyName(node))) {
            access.collections.push({ collection: stageTarget(node.value), side: STAGES.get(keyName(node)), line: node.loc.start.line });
        } else if (node.type === "Identifier" && type !== "VariablePattern") {
            if (node.name === "ß") roots.push([node, parent]);
            else if (fsNames.has(node.name)) {
                const callee = parent.type === "MemberExpression" ? parent : node;
                const call = callee === node ? parent : ancestors.at(-3);
                if (call?.type !== "CallExpression" || call.callee !== callee || fileRef(call.arguments[0]) === null) hide("a file with a computed name", node);
            } else if (!names.has(node.name) && !SAFE_GLOBALS.has(node.name)) hide("the global " + node.name, node);
        }
    });
    for (const [node, parent] of roots)
        if (!harmless.has(node) && !(parent.type === "MemberExpression" && SAFE_SIGMA.has(member(parent)))) hide("ß." + (member(parent) ?? "[computed]"), node);
    // A file without a hidden read names its files completely in fileRefs. In another one a name can be a part of a path.
    if (access.opaque === null) access.fileNames = [];
}
