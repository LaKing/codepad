// @DOC Boot-free site finder for check-raw-driver-access.mjs: the ß.db references, MongoDB driver imports and restricted-namespace operands of one parsed .mjs file.
//
// Everything is read from the acorn AST, so a comment or a string that QUOTES a call is not a site, while a
// call split over lines (`ß\n.db("system")`) is one. Names are resolved only as far as a file can show them:
// a string literal, a template literal without expressions, or an identifier declared exactly once in the
// file as `const X = "<string>"`. A computed name (`ß[name]`, a namespace built at run time) and reflection
// (`Reflect.get(ß, "db")`, `Object.values(ß)`) are invisible by construction; check-raw-driver-access.mjs
// documents those limits, this file only implements the visible part.

import fs from "node:fs";
import path from "node:path";
import { isThisImpose, parse } from "./check-service-factory-imposes.mjs";

// The packages that ARE a MongoDB driver: `mongodb` itself, and `connect-mongo`, which bundles its own copy
// (the session module's 5.9.2 copy passed the restricted-namespace gate with ß.connectionURL, probe P3).
export const DRIVER_PACKAGES = ["mongodb", "connect-mongo"];

const isDriverSpecifier = (value) => typeof value === "string" && DRIVER_PACKAGES.some((name) => value === name || value.startsWith(name + "/"));

// Where MongoDB itself reads a collection name inside a pipeline stage; the same positions ß.db's gate judges
// ("In a DATA graph, by POSITION and never by value", @database-modules/db/module.md). Everywhere else a
// string is data: `Query.search("drafts")` is not a namespace.
const STAGE_KEYS = new Set(["$lookup", "$graphLookup", "$unionWith", "$out", "$merge"]);

function keyName(property) {
    if (property?.type !== "Property" || property.computed) return null;
    if (property.key.type === "Identifier") return property.key.name;
    return typeof property.key.value === "string" ? property.key.value : null;
}

function memberName(node) {
    if (node?.type !== "MemberExpression") return null;
    if (!node.computed) return node.property.type === "Identifier" ? node.property.name : null;
    return node.property.type === "Literal" && typeof node.property.value === "string" ? node.property.value : null;
}

function field(object, name) {
    if (object?.type !== "ObjectExpression") return undefined;
    return object.properties.find((property) => keyName(property) === name)?.value;
}

// One pass over the declarations: unique string constants, aliases of ß (to a fixpoint, so `const a = ß;
// const b = a;` holds) and the functions createRequire() returned.
function bindings(parser, ast) {
    const declarators = [];
    parser.walk.full(ast, (node) => {
        if (node.type === "VariableDeclarator" && node.id.type === "Identifier") declarators.push(node);
    });
    const seen = new Map();
    for (const { id } of declarators) seen.set(id.name, (seen.get(id.name) ?? 0) + 1);
    const constants = new Map();
    for (const { id, init } of declarators) {
        const value = init?.type === "Literal" ? init.value : init?.type === "TemplateLiteral" && init.expressions.length === 0 ? init.quasis[0].value.cooked : null;
        if (seen.get(id.name) === 1 && typeof value === "string") constants.set(id.name, value);
    }
    const aliases = new Set();
    const requires = new Set(["require"]);
    let grew = true;
    while (grew) {
        grew = false;
        for (const { id, init } of declarators) {
            if (!aliases.has(id.name) && isSigma(init, aliases)) {
                aliases.add(id.name);
                grew = true;
            }
            if (init?.type === "CallExpression" && init.callee.type === "Identifier" && init.callee.name === "createRequire") requires.add(id.name);
        }
    }
    return { constants, aliases, requires };
}

// The ß object: the global itself, globalThis.ß / global.ß, or a local alias of either.
function isSigma(node, aliases) {
    if (node?.type === "Identifier") return node.name === "ß" || aliases.has(node.name);
    if (node?.type === "MemberExpression" && node.object.type === "Identifier") return ["globalThis", "global"].includes(node.object.name) && memberName(node) === "ß";
    return false;
}

// `this.impose(ß.db);` as a statement of its own declares the dependency check-service-factory-imposes.mjs
// asks for (a module whose selftests call ß.db( imposes it, often in module.mjs) and obtains nothing. Its
// result used (`const db = this.impose(ß.db)`) is a handle like any other read.
function isDeclaration(node, ancestors) {
    const call = ancestors[ancestors.length - 2];
    const statement = ancestors[ancestors.length - 3];
    return call?.type === "CallExpression" && call.arguments[0] === node && isThisImpose(call.callee) && statement?.type === "ExpressionStatement";
}

function destructuresDb(pattern, init, aliases) {
    if (pattern?.type !== "ObjectPattern" || !isSigma(init, aliases)) return false;
    return pattern.properties.some((property) => keyName(property) === "db");
}

// A pattern directory's definition files, each with the collection the database-patterns loader names it by:
// the file name's first dot segment, or the folder for a file one level down.
function patternFiles(dir, pattern) {
    const root = path.join(dir, pattern);
    if (!fs.existsSync(root)) return [];
    const files = [];
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        const full = path.join(root, entry.name);
        if (entry.isFile() && entry.name.endsWith(".mjs")) files.push({ file: full, collection: entry.name.split(".")[0] });
        if (entry.isDirectory())
            for (const inner of fs.readdirSync(full).filter((name) => name.endsWith(".mjs"))) files.push({ file: path.join(full, inner), collection: entry.name });
    }
    return files;
}

// The restricted namespaces, read from the definitions themselves rather than listed here: a pattern file whose
// `flags` (a property, or a `const flags`) carries `restricted: true`, in the database its literal `database`
// property names (initDefinition.mjs registers exactly those with ß.db.restrict). The pattern names are every
// module's patterns/*.mjs. owners: Map<"db.coll", module>; restricted is the shape findSites() reads.
export function findRestricted(parser, modules, rel) {
    const patterns = new Set();
    for (const info of modules.values()) for (const { file } of patternFiles(info.dir, "patterns")) patterns.add(path.basename(file).split(".")[0]);
    const owners = new Map();
    const failures = [];
    for (const [module, info] of modules) {
        for (const { file, collection } of [...patterns].flatMap((pattern) => patternFiles(info.dir, pattern))) {
            let ast;
            try {
                ast = parse(parser, fs.readFileSync(file, "utf8"));
            } catch (error) {
                failures.push(rel(file) + ": " + error.message);
                continue;
            }
            let restricted = false;
            const databases = new Set();
            parser.walk.fullAncestor(ast, (node, state, ancestors) => {
                const key = keyName(node);
                if (key === "database" && node.value.type === "Literal" && typeof node.value.value === "string") databases.add(node.value.value);
                const holder = ancestors[ancestors.length - 3];
                const inFlags = keyName(holder) === "flags" || (holder?.type === "VariableDeclarator" && holder.id.name === "flags");
                if (key === "restricted" && node.value.type === "Literal" && node.value.value === true && inFlags) restricted = true;
            });
            if (restricted && databases.size !== 1)
                failures.push(rel(file) + ": flags.restricted without exactly one literal `database` property, so its namespace cannot be read");
            else if (restricted) owners.set([...databases][0] + "." + collection, module);
        }
    }
    const collections = new Map();
    for (const name of owners.keys()) {
        const [database, ...rest] = name.split(".");
        collections.set(rest.join("."), (collections.get(rest.join(".")) ?? new Set()).add(database));
    }
    return { owners, restricted: { namespaces: new Set(owners.keys()), collections }, failures };
}

// restricted: { namespaces: Set<"db.coll">, collections: Map<coll, Set<db>> }. Returns
// [{ kind: "ß.db" | "driver" | "namespace", line, detail, namespaces? }]; a namespace site carries every
// restricted namespace it may name, so the caller can exempt the owner.
export function findSites(parser, ast, restricted) {
    const { constants, aliases, requires } = bindings(parser, ast);
    const text = (node) => {
        if (node?.type === "Literal" && typeof node.value === "string") return node.value;
        if (node?.type === "TemplateLiteral" && node.expressions.length === 0) return node.quasis[0].value.cooked;
        if (node?.type === "Identifier" && constants.has(node.name)) return constants.get(node.name);
        return null;
    };
    const sites = [];
    const add = (kind, node, detail, namespaces) => sites.push({ kind, line: node.loc.start.line, detail, ...(namespaces ? { namespaces } : {}) });
    // A collection operand: with a known database it must match exactly; without one the bare name decides.
    const operand = (node, collection, database) => {
        const dbs = restricted.collections.get(collection);
        if (!dbs) return;
        const names = [...dbs].filter((db) => database === null || database === db).map((db) => db + "." + collection);
        if (names.length > 0) add("namespace", node, (database === null ? "" : database + ".") + collection, names);
    };
    const stage = (node, key, value) => {
        const spec = key === "$merge" && value?.type === "ObjectExpression" ? field(value, "into") : key === "$lookup" || key === "$graphLookup" ? field(value, "from") : value;
        if (text(spec) !== null) return operand(node, text(spec), null);
        if (spec?.type === "ObjectExpression" && text(field(spec, "coll")) !== null) operand(node, text(field(spec, "coll")), text(field(spec, "db")));
    };

    parser.walk.fullAncestor(ast, (node, state, ancestors) => {
        switch (node.type) {
            case "MemberExpression":
                if (memberName(node) === "db" && isSigma(node.object, aliases) && !isDeclaration(node, ancestors)) add("ß.db", node, "ß.db");
                break;
            case "VariableDeclarator":
                if (destructuresDb(node.id, node.init, aliases)) add("ß.db", node, "{ db } = ß");
                break;
            case "AssignmentExpression":
                if (destructuresDb(node.left, node.right, aliases)) add("ß.db", node, "{ db } = ß");
                break;
            case "ImportDeclaration":
            case "ExportNamedDeclaration":
            case "ExportAllDeclaration":
            case "ImportExpression":
                if (isDriverSpecifier(text(node.source))) add("driver", node, "import " + text(node.source));
                break;
            case "CallExpression": {
                const { callee, arguments: args } = node;
                const loader = (callee.type === "Identifier" && requires.has(callee.name)) || memberName(callee) === "resolve" || callee.type === "CallExpression";
                if (loader && isDriverSpecifier(text(args[0]))) add("driver", node, "require " + text(args[0]));
                if (memberName(callee) === "collection" && text(args[0]) !== null) {
                    const receiver = callee.object.type === "CallExpression" ? text(callee.object.arguments[0]) : null;
                    operand(node, text(args[0]), receiver);
                }
                for (let i = 0; i + 1 < args.length; i++) {
                    const name = text(args[i]) + "." + text(args[i + 1]);
                    if (restricted.namespaces.has(name)) add("namespace", node, name, [name]);
                }
                break;
            }
            case "ObjectExpression": {
                const name = text(field(node, "database")) + "." + text(field(node, "collection"));
                if (restricted.namespaces.has(name)) add("namespace", node, name, [name]);
                break;
            }
            case "Property":
                if (STAGE_KEYS.has(keyName(node))) stage(node, keyName(node), node.value);
                break;
            case "Literal":
            case "TemplateLiteral":
                if (restricted.namespaces.has(text(node))) add("namespace", node, text(node), [text(node)]);
                break;
        }
    });
    return sites;
}
