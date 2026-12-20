// @DOC Boot-free site finder for check-read-scope.mjs: every place one parsed .mjs file evaluates the Read or Reference scope itself instead of asking the read gate.
//
// Read from the acorn AST, so a comment that names a scope is not a site. A "permission handle" is a permission chain
// (`X.permissions.context|sid|of(…)`, optional chaining and static bracket members such as `X["permissions"]` and
// `.permissions["context"]` included) or a const initialised to one. Four kinds:
//   call        — a call of a member named CollectionDocumentsRead / CollectionDocumentsReference, any receiver, or of
//                 the proxy's `Read` alias (permissions.mjs) on a permission handle, by dot or static bracket;
//   computed    — a call through a computed, non-literal key on a permission handle: its scope cannot be known;
//   literal     — a string (or expression-free template) equal to one of the two scope names or to the prefix
//                 "CollectionDocuments", wherever it stands except as a plain object key (scope vocabulary);
//   destructure — an object-pattern key with one of the two names, or `Read` destructured from a permission handle.
//   rows        — a read of `readScope.rows` (the all-or-filter form): only the consumers whose every row read goes
//                 through the relation-filtered primitives may ask it; check-read-scope.mjs holds their list.
// Not sites: a declaration or object key so named (the channel views' PermissionScope vocabulary), a member READ such as
// `Permission.CollectionDocumentsRead.block()`, and `Read` anywhere but on a permission handle (a common word). Blind by
// construction to a scope method handed on by reference (`const f = P.CollectionDocumentsRead; f()`), longer alias
// chains and reflection: accident-grade, as documented.

export const SCOPES = new Set(["CollectionDocumentsRead", "CollectionDocumentsReference", "CollectionDocumentsRelated"]);
const LITERALS = new Set([...SCOPES, "CollectionDocuments"]);
const CHAIN_ENTRIES = new Set(["context", "sid", "of"]);
const ALIAS = "Read";

const unwrap = (node) => (node?.type === "ChainExpression" ? node.expression : node);

function stringValue(node) {
    if (node?.type === "Literal" && typeof node.value === "string") return node.value;
    if (node?.type === "TemplateLiteral" && node.expressions.length === 0) return node.quasis[0].value.cooked;
    return null;
}

// A dot member's name (`a.b`), or null.
function memberName(node) {
    if (node?.type !== "MemberExpression" || node.computed) return null;
    return node.property.type === "Identifier" ? node.property.name : null;
}

// A member's name whether dot or static bracket (`a.b`, `a["b"]`, an expression-free template key), or null.
function staticName(node) {
    if (node?.type !== "MemberExpression") return null;
    return node.computed ? stringValue(node.property) : memberName(node);
}

// `<anything>.permissions.context()` / `.sid(…)` / `.of(…)`, optional chaining and static brackets included.
function isPermissionChain(node) {
    const call = unwrap(node);
    if (call?.type !== "CallExpression") return false;
    const callee = unwrap(call.callee);
    return CHAIN_ENTRIES.has(staticName(callee)) && staticName(unwrap(callee.object)) === "permissions";
}

function keyName(property) {
    if (property?.type !== "Property" || property.computed) return null;
    return property.key.type === "Identifier" ? property.key.name : stringValue(property.key);
}

export function findReadScopeSites(parser, ast) {
    const aliases = new Set();
    parser.walk.full(ast, (node) => {
        if (node.type === "VariableDeclarator" && node.id.type === "Identifier" && isPermissionChain(node.init)) aliases.add(node.id.name);
    });
    const isHandle = (node) => isPermissionChain(node) || (unwrap(node)?.type === "Identifier" && aliases.has(unwrap(node).name));
    const sites = [];
    const add = (node, kind, detail) => sites.push({ kind, line: node.loc.start.line, detail });
    parser.walk.fullAncestor(ast, (node, state, ancestors) => {
        const parent = ancestors[ancestors.length - 2];
        if (node.type === "CallExpression") {
            const callee = unwrap(node.callee);
            const name = memberName(callee);
            if (name !== null && SCOPES.has(name)) add(node, "call", "." + name + "()");
            if (callee?.type !== "MemberExpression" || !isHandle(callee.object)) return;
            if (staticName(callee) === ALIAS) add(node, "call", (callee.computed ? '["Read"]' : ".Read") + "() on a permission handle");
            else if (callee.computed && stringValue(callee.property) === null) add(node, "computed", "[…]() on a permission handle");
        } else if (node.type === "MemberExpression" && staticName(node) === "rows" && staticName(unwrap(node.object)) === "readScope") {
            add(node, "rows", "readScope.rows");
        } else if (node.type === "Literal" || node.type === "TemplateLiteral") {
            const value = stringValue(node);
            if (value === null || !LITERALS.has(value)) return;
            if (parent?.type === "Property" && parent.key === node && !parent.computed) return;
            add(node, "literal", JSON.stringify(value));
        } else if (node.type === "ObjectPattern") {
            const fromHandle = parent?.type === "VariableDeclarator" && parent.id === node && isHandle(parent.init);
            for (const property of node.properties) {
                const name = keyName(property);
                if (name !== null && (SCOPES.has(name) || (fromHandle && name === ALIAS))) add(property, "destructure", "{ " + name + " }");
            }
        }
    });
    return sites.sort((a, b) => a.line - b.line);
}
