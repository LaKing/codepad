// @DOC Static evaluation of a computed import specifier for the import checkers: the string pieces an expression is built from (run-time parts marked) and the one module it can reach.

import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SUFFIXES = ["general", "loaders", "modules"];
const HOLE = "\u0000";
// Pitfall: a private-use character, not a control one: the URL parser strips leading and trailing C0 controls, so a trailing run-time name would vanish.
const NAME = "";
// Enumeration bound: a site with more run-time segments that can change form than this is unvetted.
const MAX_VARYING = 8;

// The full string of pieces, or null when a part is known only at run time.
export function known(pieces) {
    return pieces.includes(null) ? null : pieces.join("");
}

function isCollection(name) {
    return SUFFIXES.some((suffix) => name.endsWith("-" + suffix));
}

function fileURL(value, base) {
    try {
        return new URL(value, base).href;
    } catch {
        return null;
    }
}

// The pieces of a computed specifier, in order: strings, and null for a part known only at run time (ß.CWD, process.cwd(), a parameter). Followed through +, template
// text, same-file const bindings, path.join/resolve/dirname, .href, import.meta.url/filename/dirname, pathToFileURL/fileURLToPath and new URL(<value>, <base>) with a
// known base. A value whose head is known up to a "/" keeps that head resolved against the base and its run-time rest, so reachOf can still read the directory it names.
export function piecesOf(node, file, constants, depth = 0) {
    const next = (inner) => (depth > 20 || !inner ? [null] : piecesOf(inner, file, constants, depth + 1));
    const { type, callee } = node;
    if (type === "Literal") return [typeof node.value === "string" ? node.value : null];
    if (type === "TemplateLiteral") return node.quasis.flatMap((quasi, i) => [quasi.value.cooked ?? null, ...(i < node.expressions.length ? next(node.expressions[i]) : [])]);
    if (type === "BinaryExpression" && node.operator === "+") return [...next(node.left), ...next(node.right)];
    if (type === "Identifier") {
        const init = constants.resolve(node);
        return init ? next(init) : [null];
    }
    if (type === "MemberExpression" && node.object.type === "MetaProperty" && !node.computed) {
        const meta = { url: pathToFileURL(file).href, filename: file, dirname: path.dirname(file) }[node.property.name];
        return [meta ?? null];
    }
    if (type === "MemberExpression" && !node.computed && node.property.name === "href") return next(node.object);
    if (type === "NewExpression" && callee.name === "URL" && node.arguments.length === 2) return urlPieces(next(node.arguments[0]), known(next(node.arguments[1])));
    if (type === "CallExpression" && callee.type === "Identifier" && ["pathToFileURL", "fileURLToPath"].includes(callee.name)) {
        const pieces = next(node.arguments[0]);
        const value = known(pieces);
        if (value === null) return pieces;
        try {
            return [callee.name === "pathToFileURL" ? pathToFileURL(value).href : fileURLToPath(value)];
        } catch {
            return [null];
        }
    }
    if (type === "CallExpression" && callee.type === "MemberExpression" && callee.object.name === "path" && ["join", "resolve", "dirname"].includes(callee.property.name)) {
        if (callee.property.name === "dirname") {
            const value = known(next(node.arguments[0]));
            return [value === null ? null : path.posix.dirname(value)];
        }
        return pathCall(callee.property.name, node.arguments.map(next));
    }
    return [null];
}

function urlPieces(pieces, base) {
    if (base === null) return [null];
    const value = known(pieces);
    if (value !== null) return [fileURL(value, base)];
    if (typeof pieces[0] !== "string" || !pieces[0].includes("/")) return [null];
    const cut = pieces[0].lastIndexOf("/") + 1;
    const head = fileURL(pieces[0].slice(0, cut), base);
    return head === null ? [null] : [head, pieces[0].slice(cut), ...pieces.slice(1)];
}

// An argument with a run-time head (ß.CWD + …) counts as absolute: whether it really restarts the path cannot change the verdict, the head is read as the project root.
function startsAbsolute(pieces) {
    const head = pieces.find((piece) => piece !== "");
    return head === null || (typeof head === "string" && head.startsWith("/"));
}

// path.join and path.resolve as Node runs them: join concatenates and normalizes; resolve restarts at its last absolute argument, else at the run-time process cwd.
function pathCall(method, args) {
    let parts = args;
    if (method === "resolve") {
        const start = parts.findLastIndex(startsAbsolute);
        parts = start < 0 ? [[null], ...parts] : parts.slice(start);
    }
    const pieces = parts.flatMap((part, i) => (i === 0 ? part : ["/", ...part]));
    if (known(pieces) === null) return pieces;
    return [method === "resolve" ? path.posix.resolve(known(pieces)) : path.posix.join(...parts.map(known))];
}

// The names a binding pattern declares: an identifier, or every identifier of a destructuring pattern.
function patternNames(pattern, out) {
    if (!pattern) return out;
    if (pattern.type === "Identifier") out.push(pattern.name);
    else if (pattern.type === "ObjectPattern") for (const property of pattern.properties) patternNames(property.type === "RestElement" ? property.argument : property.value, out);
    else if (pattern.type === "ArrayPattern") for (const element of pattern.elements) patternNames(element, out);
    else if (pattern.type === "RestElement") patternNames(pattern.argument, out);
    else if (pattern.type === "AssignmentPattern") patternNames(pattern.left, out);
    return out;
}

const SCOPES = new Set(["Program", "FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression", "BlockStatement", "StaticBlock"]);
const LEXICAL = new Set([...SCOPES, "ForStatement", "ForInStatement", "ForOfStatement", "SwitchStatement", "CatchClause", "ClassDeclaration", "ClassExpression"]);
const FUNCTIONS = new Set(["Program", "FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);
// Child positions a scope node does not cover: evaluated in the enclosing scope. Every other position was checked against the language: a function's default parameters
// see its parameters but not its body block (a separate BlockStatement scope; a body `var` sits in the function scope, never resolves, so it only fails closed); a
// for-in/of right side sees its loop bindings in their TDZ (no initializer: unresolved); class heritage and computed keys see only the class name (no initializer);
// a catch parameter's defaults see the parameter, the body is its own block; labels and arrow forms open no other scope.
const OUTSIDE = { SwitchStatement: "discriminant" };

// A const resolver: resolve(identifier) gives the initializer of the const that reference reads, or null. Decision: conservative lexical scoping. The reference's
// scope chain (blocks, for heads, switch, catch, class, functions, the module) is searched outwards; the first scope binding the name decides, and only a name bound
// once there, by a `const name = <init>`, resolves. Anything else (let/var, a parameter, a destructuring, a function, class, catch or import name, a name bound twice,
// or no binding at all, which a global could supply) is a run-time value: the site stays unresolvable, never resolved through a binding the reference cannot see.
// A module is strict, so neither `with` nor `eval` can add a binding to an enclosing scope.
export function constantsOf(parser, ast) {
    const bindings = new Map();
    const parentOf = new Map();
    const scopeOf = new Map();
    const declare = (scope, pattern, init = null) => {
        if (!bindings.has(scope)) bindings.set(scope, new Map());
        const names = bindings.get(scope);
        for (const name of patternNames(pattern, [])) names.set(name, names.has(name) ? { init: null } : { init });
    };
    parser.walk.fullAncestor(ast, (node, state, ancestors) => {
        const outer = ancestors.slice(0, -1);
        const nearest = (types) => outer.findLast((scope, i) => types.has(scope.type) && scope[OUTSIDE[scope.type]] !== ancestors[i + 1]) ?? ast;
        if (node.type === "Identifier") scopeOf.set(node, nearest(LEXICAL));
        if (LEXICAL.has(node.type) && node !== ast) parentOf.set(node, nearest(LEXICAL));
        if (node.type === "VariableDeclaration") {
            const scope = node.kind === "var" ? nearest(FUNCTIONS) : nearest(LEXICAL);
            for (const declarator of node.declarations) declare(scope, declarator.id, node.kind === "const" && declarator.id.type === "Identifier" ? declarator.init : null);
        } else if (node.type === "FunctionDeclaration" || node.type === "ClassDeclaration") declare(nearest(LEXICAL), node.id);
        else if (node.type === "FunctionExpression" || node.type === "ClassExpression") declare(node, node.id);
        if (FUNCTIONS.has(node.type) && node.params) for (const param of node.params) declare(node, param);
        if (node.type === "CatchClause") declare(node, node.param);
        if (["ImportSpecifier", "ImportDefaultSpecifier", "ImportNamespaceSpecifier"].includes(node.type)) declare(ast, node.local);
    });
    return {
        resolve(identifier) {
            for (let scope = scopeOf.get(identifier); scope; scope = parentOf.get(scope)) {
                const binding = bindings.get(scope)?.get(identifier.name);
                if (binding) return binding.init;
            }
            return null;
        },
    };
}

// The forms a path segment holding run-time pieces can end up as: always a name; dropped ("" or ".") only when its literal characters are at most one dot; popped
// ("..") only when its literal characters are all dots and two dots, one dot plus a run-time value ".", or two run-time values "." can meet. null when the segment
// cannot be read: a "%" beside a run-time value can become a percent escape, a percent-encoded dot ("%2e") included, so the segment's final text is unknown.
// Pitfall, the one trust of the evaluation: a run-time value is assumed to hold no "/", no ".." and no percent escape, since such a value adds or removes levels no
// static reading sees. Literal text around it is never trusted: a dot joined to a run-time value is enumerated.
function segmentForms(segment) {
    if (!segment.includes(HOLE)) return [segment];
    const literal = segment.replaceAll(HOLE, "");
    if (literal.includes("%")) return null;
    const holes = segment.length - literal.length;
    const forms = [NAME];
    if (!/^\.*$/.test(literal)) return forms;
    if (literal.length <= 1) forms.push(".");
    if (literal.length === 2 || (literal.length === 1 && holes >= 1) || (literal.length === 0 && holes >= 2)) forms.push("..");
    return forms;
}

// What a computed specifier reaches: { bare } for a package specifier, { target, module } when every form it can take lands in one module (module null outside every
// module, e.g. @boilerplate/…), or { unresolved: true }. target is root-relative, a run-time segment shown as "*". A run-time head is read as the project root (ß.CWD),
// so the path is read from its first collection directory on.
export function reachOf(pieces, root, file) {
    // A path specifier is resolved as Node's ESM loader does, as a URL against the importing file: dot
    // segments, percent-encoded ones included (%2e%2e), climb, other escapes are decoded, ?query and #hash
    // are not path. An encoded "/" makes fileURLToPath throw, as it does at load time.
    const toRel = (value) => {
        if (!value.startsWith("file:") && !value.startsWith("/") && !value.startsWith("./") && !value.startsWith("../")) return undefined;
        try {
            return path
                .relative(root, fileURLToPath(new URL(value, pathToFileURL(file))))
                .split(path.sep)
                .join("/");
        } catch {
            return null;
        }
    };
    // The same resolution for a path read from the project root ("/" is the root): its segments, or null.
    const segmentsOf = (text) => {
        try {
            return path.posix.normalize(fileURLToPath(new URL(text.replace(/^\/+/, "/"), "file:///"))).split("/");
        } catch {
            return null;
        }
    };
    const value = known(pieces);
    if (value !== null) {
        const target = toRel(value);
        if (target === undefined) return { bare: value };
        if (target === null) return { unresolved: true };
        // As a written specifier: a target outside every module is reached by no module (module null).
        const parts = target.split("/");
        return { target, module: parts.length > 2 && isCollection(parts[0]) ? parts[0] + "/" + parts[1] : null };
    }
    const headKnown = typeof pieces[0] === "string" && pieces[0] !== "";
    let base = "";
    let rest;
    if (headKnown) {
        const cut = pieces[0].lastIndexOf("/") + 1;
        base = cut === 0 ? undefined : toRel(pieces[0].slice(0, cut));
        if (base === undefined || base === null || base.startsWith("..")) return { unresolved: true };
        rest =
            pieces[0].slice(cut) +
            pieces
                .slice(1)
                .map((piece) => piece ?? HOLE)
                .join("");
    } else {
        rest = pieces
            .slice(pieces.indexOf(null) + 1)
            .map((piece) => piece ?? HOLE)
            .join("");
    }
    const choices = rest.split("/").map(segmentForms);
    if (choices.includes(null) || choices.filter((forms) => forms.length > 1).length > MAX_VARYING) return { unresolved: true };
    let combinations = [[]];
    for (const forms of choices) combinations = combinations.flatMap((prefix) => forms.map((form) => [...prefix, form]));
    const prefix = "/" + (headKnown ? base + "/" : "");
    const read = (segments) => {
        const parts = segmentsOf(prefix + segments.join("/"));
        if (parts === null) return null;
        const start = headKnown ? 1 : parts.findIndex((part) => isCollection(part) || part === "@boilerplate");
        if (start < 0) return null;
        const at = parts.slice(start);
        if (at.length < 2 || at[0].includes(NAME) || at[1].includes(NAME)) return null;
        if (at[0] === "@boilerplate") return "@boilerplate/" + at[1];
        return isCollection(at[0]) ? at[0] + "/" + at[1] : null;
    };
    const reached = new Set(combinations.map((segments) => read(segments.map((segment) => segment.replaceAll(HOLE, NAME)))));
    if (reached.size !== 1 || reached.has(null)) return { unresolved: true };
    const [module] = reached;
    const shown = segmentsOf(prefix + rest.replaceAll(HOLE, NAME))
        .join("/")
        .replaceAll(NAME, "*");
    const target = headKnown ? shown.slice(1) : shown.slice(shown.indexOf("/" + module.split("/")[0] + "/") + 1);
    return { target, module: module.startsWith("@boilerplate/") ? null : module };
}
