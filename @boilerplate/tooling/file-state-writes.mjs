// @DOC Boot-free detection of file-level state: every write, from inside a function, to a binding declared at the top level of one ES module.
//
// check-fun-purity.mjs applies it to fun/ files ("fun/ keeps no state"). It works on the AST the caller parsed (acorn, as
// import-specifiers.mjs loads it), so a file is parsed once.
//
// A file-level binding: a top-level var/let/const (destructuring included), function or class declaration, exported or
// not, and an import's local name. Only writes inside a function body count: top-level statements run once at import
// and build the file's constants, so `const T = new Map(); T.set(…)` at the top level is construction, not state.
// A write: an assignment to the binding (any operator, destructuring included), ++/-- on it or on a member rooted at it,
// an assignment to or `delete` of such a member, a member target in a destructuring assignment (`({ a: X.b } = v)`), a
// for-in/for-of head that is not a declaration (`for (X of list)`), a call of a MUTATORS method on it (`X.set()`,
// `X.a.push()`), and Object.assign/defineProperty/defineProperties/setPrototypeOf or Reflect.set/deleteProperty/
// defineProperty with it as the first argument. A member is rooted at X also through an ELEMENT_ACCESSORS call, which
// returns an element X holds (`X.get(k).push(v)`, `X.find(f).n = 1`); other calls (`X.slice().sort()`) return a copy or
// a fresh value and end the chain. A name shadowed by a parameter or a local declaration is not the file-level binding.
// Not followed (a write escapes): an alias (`const m = X; m.set()`), a computed method name (`X["set"]()`), a computed
// index on a call result (`Object.values(X)[0].push()`), a value a function returns (`state().push()`), `this` (the
// per-file module context), globals such as ß.*, and mutation done inside a function of another file.

const MUTATORS = new Set(["set", "add", "delete", "clear", "push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin"]);
const STATIC_MUTATORS = {
    Object: new Set(["assign", "defineProperty", "defineProperties", "setPrototypeOf"]),
    Reflect: new Set(["set", "deleteProperty", "defineProperty"]),
};
const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);
const LOOPS = new Set(["ForStatement", "ForInStatement", "ForOfStatement"]);
// Calls that return an element held in their receiver, so a write on the result writes the receiver (`m.get(k).push(v)`).
const ELEMENT_ACCESSORS = new Set(["get", "at", "find", "findLast"]);

// The targets a pattern writes: identifiers, and in an assignment pattern also members (`({ a: s.x } = v)`).
function targets(node, out = []) {
    if (!node) return out;
    if (node.type === "Identifier" || node.type === "MemberExpression") out.push(node);
    else if (node.type === "ObjectPattern") for (const p of node.properties) targets(p.type === "RestElement" ? p.argument : p.value, out);
    else if (node.type === "ArrayPattern") for (const p of node.elements) targets(p, out);
    else if (node.type === "RestElement") targets(node.argument, out);
    else if (node.type === "AssignmentPattern") targets(node.left, out);
    return out;
}

// The identifier names a binding pattern declares.
function patternNames(node, out = []) {
    for (const target of targets(node)) if (target.type === "Identifier") out.push(target.name);
    return out;
}

// Names a statement list declares in its own block: let/const/class/function (var is hoisted, see varNames).
function blockNames(statements) {
    const out = [];
    for (const s of statements) {
        if (s.type === "VariableDeclaration" && s.kind !== "var") for (const d of s.declarations) patternNames(d.id, out);
        if ((s.type === "FunctionDeclaration" || s.type === "ClassDeclaration") && s.id) out.push(s.id.name);
    }
    return out;
}

// Every var a function body declares, in nested blocks too, but not inside nested functions.
function varNames(node, out = []) {
    if (!node || typeof node.type !== "string") return out;
    if (node.type === "VariableDeclaration" && node.kind === "var") for (const d of node.declarations) patternNames(d.id, out);
    for (const key of Object.keys(node)) {
        if (key === "loc") continue;
        const value = node[key];
        for (const child of Array.isArray(value) ? value : [value]) if (child && typeof child.type === "string" && !FUNCTIONS.has(child.type)) varNames(child, out);
    }
    return out;
}

function topLevelNames(ast) {
    const names = new Set();
    for (const node of ast.body) {
        if (node.type === "ImportDeclaration") for (const s of node.specifiers) names.add(s.local.name);
        const d = node.type === "ExportNamedDeclaration" || node.type === "ExportDefaultDeclaration" ? node.declaration : node;
        if (d?.type === "VariableDeclaration") for (const item of d.declarations) for (const name of patternNames(item.id)) names.add(name);
        if ((d?.type === "FunctionDeclaration" || d?.type === "ClassDeclaration") && d.id) names.add(d.id.name);
    }
    return names;
}

// Whether a node is `X.get(…)` or another ELEMENT_ACCESSORS call.
const accessor = (node) => node?.type === "CallExpression" && node.callee.type === "MemberExpression" && !node.callee.computed && ELEMENT_ACCESSORS.has(node.callee.property.name);

// The identifier a member chain starts from (`a` in `a.b[c].d` and in `a.get(k).d`), or the node itself.
function root(node) {
    for (;;) {
        if (node?.type === "ChainExpression") node = node.expression;
        else if (node?.type === "MemberExpression") node = node.object;
        else if (accessor(node)) node = node.callee.object;
        else return node;
    }
}

// What an assignment target (a plain one, a destructuring pattern, a for-in/of head) writes, as [identifier, how].
function assigned(left, isTop) {
    for (const target of targets(left)) if (isTop(root(target))) return [root(target), target.type === "Identifier" ? "reassigns" : "assigns a property of"];
    return null;
}

function widen(scope, names) {
    if (names.length === 0) return scope;
    const next = new Set(scope);
    for (const name of names) next.add(name);
    return next;
}

// The scope a node opens for its children: the names that shadow a file-level binding inside it.
function scopeOf(node, scope) {
    if (FUNCTIONS.has(node.type)) {
        const names = node.params.flatMap((p) => patternNames(p));
        if (node.type === "FunctionExpression" && node.id) names.push(node.id.name);
        if (node.body.type === "BlockStatement") names.push(...varNames(node.body));
        return widen(scope, names);
    }
    if (node.type === "BlockStatement") return widen(scope, blockNames(node.body));
    if (node.type === "SwitchStatement") return widen(scope, blockNames(node.cases.flatMap((c) => c.consequent)));
    if (node.type === "CatchClause") return widen(scope, patternNames(node.param));
    if (node.type === "ClassExpression" && node.id) return widen(scope, [node.id.name]);
    const head = LOOPS.has(node.type) ? (node.init ?? node.left) : null;
    if (head?.type !== "VariableDeclaration" || head.kind === "var") return scope;
    const names = head.declarations.flatMap((d) => patternNames(d.id));
    return widen(scope, names);
}

// What a node writes, as [identifier, how], when it writes a file-level binding.
function writeOf(node, isTop) {
    if (node.type === "AssignmentExpression") return assigned(node.left, isTop);
    if ((node.type === "ForOfStatement" || node.type === "ForInStatement") && node.left.type !== "VariableDeclaration") return assigned(node.left, isTop);
    if (node.type === "UpdateExpression") {
        const how = node.argument.type === "Identifier" ? "updates" : "updates a property of";
        return isTop(root(node.argument)) ? [root(node.argument), how] : null;
    }
    if (node.type === "UnaryExpression" && node.operator === "delete" && node.argument.type === "MemberExpression") {
        return isTop(root(node.argument)) ? [root(node.argument), "deletes a property of"] : null;
    }
    if (node.type !== "CallExpression") return null;
    const callee = node.callee.type === "ChainExpression" ? node.callee.expression : node.callee;
    if (callee.type !== "MemberExpression" || callee.computed) return null;
    const method = callee.property.name;
    if (MUTATORS.has(method) && isTop(root(callee.object))) return [root(callee.object), "calls ." + method + " on"];
    const statics = callee.object.type === "Identifier" ? STATIC_MUTATORS[callee.object.name] : undefined;
    if (statics?.has(method) && !isTop(callee.object) && isTop(root(node.arguments[0]))) return [root(node.arguments[0]), "calls " + callee.object.name + "." + method + " on"];
    return null;
}

// Every write to a file-level binding made inside a function: [{ line, binding, how }].
export function stateWrites(ast) {
    const top = topLevelNames(ast);
    const found = [];
    const visit = (node, scope, inFunction) => {
        const inner = scopeOf(node, scope);
        const nested = inFunction || FUNCTIONS.has(node.type);
        if (inFunction) {
            const write = writeOf(node, (id) => id?.type === "Identifier" && top.has(id.name) && !scope.has(id.name));
            if (write) found.push({ line: node.loc.start.line, binding: write[0].name, how: write[1] });
        }
        for (const key of Object.keys(node)) {
            if (key === "loc") continue;
            const value = node[key];
            for (const child of Array.isArray(value) ? value : [value]) if (child && typeof child.type === "string") visit(child, inner, nested);
        }
    };
    visit(ast, new Set(), false);
    return found;
}
