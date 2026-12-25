// @DOC The edges of one file that a database definition closure follows beyond imports and wiring (hooks, assigned globals, folder loaders, ModuleManager lookups), the edges no rule can follow, and its named database reader and writer sites.
//
// contract-sites.mjs scanAst calls scanFormatEdges() with the parsed tree; contract-inventory.mjs indexes the result
// and format-sources.mjs builds the definition closure from it. An edge is "open" when its target is computed: a
// dynamic import(), ß[expr], a computed hook name, a ModuleManager lookup or a folder loader with a computed name.
// Each open edge carries the scope of files it can reach (format-sources.mjs reaches()): "any", "global" (a ß.<name>
// publisher or assigner), "hooks" (a hook handler), "module" (an entry or wired file), "dir:<name>" (a module
// directory of that name) or "wired:<kind>/<name>" (that wired entry in any module). Rules: @boilerplate/documentation/format-contracts.md.
const WIRED = new Set(["fun", "run", "store", "commands"]);
const FOLDER_LOADERS = new Set(["loadModulesFolderFunctions", "loadFolderFunctions"]);
const LOOKUPS = new Set(["getModuleExports", "getModuleContext"]);
export const WRITES = new Set([
    "save",
    "patch",
    "insert",
    "insertOne",
    "insertMany",
    "update",
    "updateOne",
    "updateMany",
    "replaceOne",
    "remove",
    "delete",
    "deleteOne",
    "deleteMany",
]);
export const READS = new Set(["find", "findOne", "findById", "query", "items", "first", "count", "countDocuments", "aggregate"]);

const isIdent = (node, name) => node?.type === "Identifier" && node.name === name;
const literal = (node) => (node?.type === "Literal" && typeof node.value === "string" ? node.value : null);
const propName = (node) => (node.computed ? literal(node.property) : node.property.name);
const sigma = (node) => node?.type === "MemberExpression" && isIdent(node.object, "ß");

// ß.database("<db>"?).collection("<c>") or ß.<pattern>("<db>"?).collection("<c>"): { database|null, collection } or null.
function collectionRef(node) {
    if (node?.type !== "CallExpression" || node.callee.type !== "MemberExpression" || propName(node.callee) !== "collection") return null;
    const collection = literal(node.arguments[0]);
    const db = node.callee.object;
    if (collection === null || db?.type !== "CallExpression" || !sigma(db.callee) || db.callee.computed) return null;
    if (db.arguments.length > 0 && literal(db.arguments[0]) === null) return null;
    return { database: literal(db.arguments[0]), collection };
}

// A writer keeps fields it does not name when it patches; a payload object with _id replaces the document; without
// _id it creates one. Anything else (a variable payload, a document() handle) is unknown.
function writerStyle(method, call) {
    if (method === "patch" || method === "updateOne" || method === "updateMany" || method === "update") return "preserve";
    const payload = call?.arguments?.[0];
    if (method === "save" && payload?.type === "ObjectExpression")
        return payload.properties.some((p) => p.type === "Property" && (p.key.name === "_id" || p.key.value === "_id")) ? "replace" : "create";
    if (method === "insert" || method === "insertOne" || method === "insertMany") return "create";
    return "unknown";
}

export function scanFormatEdges(parser, ast, rel, out) {
    Object.assign(out, { hooks: new Set(), assigns: new Set(), folders: new Set(), modules: new Set(), dynamic: [], open: [], dbSites: [] });
    const aliases = new Map();
    parser.walk.full(ast, (node) => {
        if (node.type !== "VariableDeclarator" || node.id.type !== "Identifier") return;
        const ref = collectionRef(node.init);
        if (ref) aliases.set(node.id.name, ref);
    });
    const open = (reason, node, scope) => out.open.push({ reason, scope, file: rel, line: node.loc.start.line });
    parser.walk.fullAncestor(ast, (node, _state, ancestors) => {
        const parent = ancestors[ancestors.length - 2];
        // A literal package import is no edge: packages stay fixed across a quick deploy (its blockers refuse manifest changes).
        if (node.type === "ImportExpression" && literal(node.source) !== null) return /^\.\.?\//.test(literal(node.source)) && out.dynamic.push(literal(node.source));
        if (node.type === "ImportExpression") return open("dynamic import() with a computed specifier", node, "any");
        if (node.type === "AssignmentExpression" && sigma(node.left) && !node.left.computed) return out.assigns.add(node.left.property.name);
        if (node.type === "MemberExpression") {
            if (isIdent(node.object, "ß") && node.computed && literal(node.property) === null) return open("computed ß[...] access", node, "global");
            const hooksOf = node.object.type === "MemberExpression" && !node.object.computed && node.object.property.name === "hooks";
            if (hooksOf && (isIdent(node.object.object, "ß") || node.object.object.type === "ThisExpression")) {
                const name = propName(node);
                if (name === null) open("computed hook name", node, "hooks");
                else out.hooks.add(name);
            }
            const ref = node.object.type === "Identifier" ? aliases.get(node.object.name) : collectionRef(node.object);
            if (!ref || node.computed) return;
            const method = node.property.name;
            const call = parent?.type === "CallExpression" && parent.callee === node ? parent : null;
            if (WRITES.has(method)) out.dbSites.push({ ...ref, side: "writer", style: writerStyle(method, call), file: rel, line: node.loc.start.line });
            else if (READS.has(method)) out.dbSites.push({ ...ref, side: "reader", style: null, file: rel, line: node.loc.start.line });
            return;
        }
        if (node.type !== "CallExpression" || node.callee.type !== "MemberExpression") return;
        const method = propName(node.callee);
        if (FOLDER_LOADERS.has(method)) {
            // loadModulesFolderFunctions(folder) and loadFolderFunctions(repository, collection, module, ...folders):
            // the literal folder names reach every module directory of that name; a computed one reaches anything.
            const names = method === "loadModulesFolderFunctions" ? node.arguments.slice(0, 1) : node.arguments.slice(3);
            if (names.length === 0 || names.some((n) => literal(n) === null)) return open("folder loader " + method + " with a computed folder", node, "any");
            names.forEach((n) => out.folders.add(literal(n)));
            return;
        }
        if (!LOOKUPS.has(method) || !(node.callee.object.type === "MemberExpression" && propName(node.callee.object) === "ModuleManager")) return;
        const module = literal(node.arguments[0]);
        const kind = literal(node.arguments[1]);
        const member = parent?.type === "MemberExpression" && parent.object === node ? propName(parent) : null;
        const wired = method === "getModuleExports" && WIRED.has(kind);
        const scope = wired && member !== null ? "wired:" + kind + "/" + member : wired ? "dir:" + kind : "module";
        // getModuleExports(x, "run") alone as an if test reads no value; with a literal member it reaches <any>/run/<member>.mjs.
        if (module === null && parent?.type === "IfStatement" && parent.test === node) return;
        if (module === null) return open("ModuleManager." + method + " with a computed module name", node, scope);
        // A literal lookup reaches that module's entry files: they supply its context members.
        out.modules.add(module.replace(/@(dev|prod)$/, ""));
        // getModuleContext("M").<kind>.<name> is wiring already (contract-sites receiverModule); getModuleExports("M", "<kind>").<name> is wired here.
        if (method === "getModuleExports" && WIRED.has(kind) && parent?.type === "MemberExpression" && parent.object === node && propName(parent) !== null)
            out.wiring.push({ module: module.replace(/@(dev|prod)$/, ""), kind, name: propName(parent) });
        else if (method === "getModuleExports") open("ModuleManager.getModuleExports(" + JSON.stringify(module) + ") without a literal wired member", node, scope);
    });
}
