// @DOC Boot-free AST predicates of check-optional-dependencies.mjs: the sites where module code branches on another module's or a ß factory's presence, or imposes conditionally.
//
// The forms and the exclusions are listed in check-optional-dependencies.mjs's header; this file
// implements them and nothing else. `findSites` walks one parsed file and returns its sites; the
// caller supplies the owner of every factory name (`owner(name)`) and the file's module.

const isß = (node) => node?.type === "Identifier" && node.name === "ß";
const strip = (node) => (node?.type === "ChainExpression" ? node.expression : node);

// The property name of a member expression: `a.b` and `a["b"]` alike, undefined when computed from a non-literal.
export function key(node) {
    if (node?.type !== "MemberExpression") return undefined;
    if (!node.computed) return node.property?.name;
    return node.property?.type === "Literal" && typeof node.property.value === "string" ? node.property.value : undefined;
}

const ßname = (node) => (node?.type === "MemberExpression" && isß(node.object) ? key(node) : undefined);
const literal = (node) => (node?.type === "Literal" && typeof node.value === "string" ? node.value : undefined);

// `ß.<name> = …` assignments, the globals a module publishes outside ß.<name>.mjs primitives.
export function assignedGlobals(parser, ast) {
    const names = [];
    parser.walk.full(ast, (node) => {
        if (node.type === "AssignmentExpression" && node.operator === "=" && ßname(node.left) !== undefined) names.push(ßname(node.left));
    });
    return names;
}

const isListing = (node) =>
    node?.type === "CallExpression" && (ßname(node.callee) === "modules" || (key(node.callee) === "listModules" && ßname(node.callee.object) === "ModuleManager"));
const MEMBERSHIP = new Set(["includes", "indexOf", "lastIndexOf", "some", "every", "find", "findIndex", "findLast", "findLastIndex"]);
const KERNEL_READS = { getModuleContext: 0, getModuleExports: 0, resolveRunner: 1 };

function markerName(node) {
    if (node?.type === "MemberExpression" && ßname(node.object) === "module") return key(node);
    if (node?.type === "CallExpression" && ßname(node.callee) === "module") return literal(node.arguments[0]);
    return undefined;
}

function kernelTarget(node) {
    if (node?.type !== "CallExpression" || ßname(node.callee?.object) !== "ModuleManager") return undefined;
    const at = KERNEL_READS[key(node.callee)];
    return at === undefined ? undefined : literal(node.arguments[at]);
}

// `"f" in ß`, Object.hasOwn(ß, "f"), Reflect.has(ß, "f"), ß.hasOwnProperty("f"), Object.prototype.hasOwnProperty.call(ß, "f")
function ownPropertyTest(node) {
    if (node.type === "BinaryExpression" && node.operator === "in" && isß(node.right)) return literal(node.left);
    if (node.type !== "CallExpression") return undefined;
    const callee = strip(node.callee);
    const fn = key(callee);
    const object = callee?.object;
    if ((fn === "hasOwn" && object?.name === "Object") || (fn === "has" && object?.name === "Reflect")) return isß(node.arguments[0]) ? literal(node.arguments[1]) : undefined;
    if (fn === "hasOwnProperty" && isß(object)) return literal(node.arguments[0]);
    if (fn === "call" && key(object) === "hasOwnProperty") return isß(node.arguments[0]) ? literal(node.arguments[1]) : undefined;
    return undefined;
}

const isNullish = (node) =>
    (node?.type === "Literal" && node.value === null) ||
    (node?.type === "Identifier" && node.name === "undefined") ||
    (node?.type === "UnaryExpression" && node.operator === "void");
const TESTED_BY = new Set(["IfStatement", "ConditionalExpression", "WhileStatement", "DoWhileStatement", "ForStatement"]);

// Is `child`'s truth value what decides? anc[i] is its parent.
function tested(child, anc, i) {
    const parent = anc[i];
    if (!parent) return false;
    if (parent.type === "ChainExpression" || parent.type === "ParenthesizedExpression") return tested(parent, anc, i - 1);
    if (TESTED_BY.has(parent.type) && parent.test === child) return true;
    if (parent.type === "UnaryExpression" && (parent.operator === "!" || parent.operator === "typeof")) return true;
    if (parent.type === "BinaryExpression" && /^[!=]==?$/.test(parent.operator) && isNullish(parent.left === child ? parent.right : parent.left)) return true;
    if (parent.type !== "LogicalExpression") return false;
    if (parent.left === child || tested(parent, anc, i - 1)) return true;
    // the right operand of a non-final link of a || / ?? chain
    const grand = anc[i - 1];
    return grand?.type === "LogicalExpression" && grand.left === parent && parent.operator !== "&&";
}

// A ?. directly on `node`: node?.x, node?.[x], node?.()
function optional(node, anc, i) {
    const parent = anc[i];
    return (parent?.type === "MemberExpression" && parent.object === node && parent.optional) || (parent?.type === "CallExpression" && parent.callee === node && parent.optional);
}

// A return or throw (not inside a nested function), or a labelled break/continue, anywhere in `statement`.
function exitsEarly(parser, statement) {
    let found = false;
    parser.walk.fullAncestor(statement, (node, _state, anc) => {
        if (found) return;
        const exit = node.type === "ReturnStatement" || node.type === "ThrowStatement" || ((node.type === "BreakStatement" || node.type === "ContinueStatement") && node.label);
        if (exit && !anc.slice(0, -1).some((a) => /Function/.test(a.type))) found = true;
    });
    return found;
}

// Whether a ?. link of the same optional chain sits on `node` or below it (a?.b.c, a.b?.(), …). A
// parenthesised inner chain is a ChainExpression and ends the walk: (a?.b).c does not short-circuit c.
function shortCircuits(node) {
    for (let n = node; n?.type === "MemberExpression" || n?.type === "CallExpression"; n = n.object ?? n.callee) if (n.optional) return true;
    return false;
}

// Why the impose at the end of `anc` runs only on some paths of its own function, or null.
function conditionalPath(parser, node, anc) {
    if (shortCircuits(node)) return "optional chain";
    let child = node;
    for (let j = anc.length - 2; j >= 0; j--) {
        const a = anc[j];
        if (/Function/.test(a.type)) return null;
        if ((a.type === "IfStatement" || a.type === "ConditionalExpression") && a.test !== child) return "branch";
        if (a.type === "LogicalExpression" && a.right === child) return "logical operand";
        if (a.type === "AssignmentExpression" && ["&&=", "||=", "??="].includes(a.operator) && a.right === child) return "logical assignment";
        if (a.type === "SwitchCase" && a.test !== child) return "switch case";
        if (a.type === "ForStatement" && (a.body === child || a.update === child)) return "loop body";
        if ((a.type === "WhileStatement" || a.type === "ForInStatement" || a.type === "ForOfStatement") && a.body === child) return "loop body";
        if (a.type === "CatchClause") return "catch clause";
        if (a.type === "CallExpression" && a.callee !== child && shortCircuits(a)) return "optional chain";
        if (a.type === "MemberExpression" && a.object !== child && shortCircuits(a)) return "optional chain";
        if (a.type === "AssignmentPattern" && a.right === child) return "default value";
        const body = a.type === "BlockStatement" || a.type === "Program" || a.type === "StaticBlock" ? a.body : a.type === "SwitchCase" ? a.consequent : null;
        if (body !== null) for (const earlier of body.slice(0, Math.max(0, body.indexOf(child)))) if (exitsEarly(parser, earlier)) return "after an early exit";
        child = a;
    }
    return null;
}

function imposeSubject(parser, argument, owner) {
    const name = ßname(argument);
    if (name !== undefined && owner(name) !== undefined) return "ß." + name;
    let target;
    if (argument)
        parser.walk.full(argument, (node) => {
            if (target === undefined && node.type === "CallExpression" && (key(strip(node.callee)) === "ingress" || key(strip(node.callee).object) === "ontest"))
                target = literal(node.arguments[0]) ?? markerName(node.arguments[0]);
        });
    return target ?? "-";
}

// Every site of one parsed file of `module`: { kind, subject, line, detail }.
export function findSites(parser, ast, module, owner) {
    const foreign = (name) => {
        const by = name === undefined ? undefined : owner(name);
        return by !== undefined && by !== module;
    };
    // Direct aliases: const x = ß.f / ß["f"]; const { f: x } = ß; const list = ß.modules()
    const aliases = new Map();
    parser.walk.full(ast, (node) => {
        if (node.type !== "VariableDeclarator") return;
        const init = strip(node.init);
        if (node.id.type === "Identifier" && foreign(ßname(init))) aliases.set(node.id.name, { kind: "factory", subject: "ß." + ßname(init) });
        if (node.id.type === "Identifier" && isListing(init)) aliases.set(node.id.name, { kind: "listing" });
        if (node.id.type === "ObjectPattern" && isß(init))
            for (const property of node.id.properties) {
                const name = property.key?.name ?? literal(property.key);
                if (foreign(name) && property.value?.type === "Identifier") aliases.set(property.value.name, { kind: "factory", subject: "ß." + name });
            }
    });

    const sites = [];
    const add = (kind, node, subject, detail) => sites.push({ kind, subject, line: node.loc.start.line, detail });
    parser.walk.fullAncestor(ast, (node, _state, anc) => {
        const i = anc.length - 2;
        const parent = anc[i];
        const listing = isListing(node.object) || aliases.get(node.object?.name)?.kind === "listing";
        if (node.type === "MemberExpression" && listing && MEMBERSHIP.has(key(node)) && parent?.type === "CallExpression" && parent.callee === node)
            add("module-listing", node, literal(parent.arguments[0]) ?? "-", key(node));
        if (node.type === "NewExpression" && node.callee?.name === "Set" && (isListing(node.arguments[0]) || aliases.get(node.arguments[0]?.name)?.kind === "listing")) {
            const has = anc[i];
            if (has?.type === "MemberExpression" && key(has) === "has") add("module-listing", node, literal(anc[i - 1]?.arguments?.[0]) ?? "-", "Set.has");
        }
        if (node.type === "MemberExpression" && node.object?.type === "MemberExpression" && key(node.object) === "ingress" && !["call", "apply", "bind", "ontest"].includes(key(node))) {
            const target = key(node);
            if (target !== undefined && target !== module) add("lenient-ingress", node, target, "property form");
        }
        const marker = markerName(node);
        if (marker !== undefined && tested(node, anc, i)) add("module-marker", node, marker, "always truthy");
        const read = kernelTarget(node);
        if (read !== undefined && read !== module && (tested(node, anc, i) || optional(node, anc, i))) add("kernel-read", node, read, tested(node, anc, i) ? "tested" : "?.");
        const name = ßname(node);
        if (foreign(name) && (tested(node, anc, i) || optional(node, anc, i))) add("factory", node, "ß." + name, tested(node, anc, i) ? "tested" : "?.");
        const own = ownPropertyTest(node);
        if (foreign(own)) add("factory", node, "ß." + own, "own-property test");
        const alias = node.type === "Identifier" ? aliases.get(node.name) : undefined;
        if (alias?.kind === "factory" && !(parent?.type === "VariableDeclarator" && parent.id === node) && (tested(node, anc, i) || optional(node, anc, i)))
            add("factory", node, alias.subject, "alias " + node.name);
        const callee = node.type === "CallExpression" ? strip(node.callee) : null;
        if (callee?.type === "MemberExpression" && callee.object?.type === "ThisExpression" && key(callee) === "impose") {
            const why = conditionalPath(parser, node, anc);
            if (why !== null) add("conditional-impose", node, imposeSubject(parser, node.arguments[0], owner), why);
        }
    });
    return sites;
}
