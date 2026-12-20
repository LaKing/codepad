// @DOC Static evaluation of a database definition without running it: the literal value a definition, seed or builder function returns, with every non-literal part marked opaque.
//
// format-sources.mjs calls evaluateExport() for program definition files and .mjs seeds. Decision: the candidate never
// runs before activation (no framework start in a source container, and a quick deploy runs it only after the
// restart), so its formats are read, never executed. A value is a plain JSON tree; a function is { $source: text }
// (the text Function#toString gives: the declaration, the expression or, for a method shorthand, the property), and
// anything else is { $opaque: "<reason> at <file>:<line>" }. A call resolves only when its callee is an imported or
// local function, this.run|fun.<x> (own module, ingress or a literal ModuleManager lookup) or ß.format.<p>, and that
// callee returns a value that reads none of its parameters. Rules: @boilerplate/documentation/format-contracts.md.
import fs from "node:fs";
import path from "node:path";

const DEPTH = 8;
const isPlain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const marker = (v) => isPlain(v) && (typeof v.$opaque === "string" || typeof v.$source === "string");
export const opaque = (v) => isPlain(v) && typeof v.$opaque === "string";
// The names a binding pattern declares: x, { a, b: c }, [d, ...e], f = 1.
function patternNames(p, out = []) {
    if (p?.type === "Identifier") out.push(p.name);
    else if (p?.type === "ObjectPattern") for (const q of p.properties) patternNames(q.type === "RestElement" ? q.argument : q.value, out);
    else if (p?.type === "ArrayPattern") for (const q of p.elements) patternNames(q, out);
    else if (p?.type === "AssignmentPattern") patternNames(p.left, out);
    else if (p?.type === "RestElement") patternNames(p.argument, out);
    return out;
}

// The database-patterns loader's ß.merge over sorted definition files, with function and opaque markers as atoms.
export function mergeValues(a, b) {
    if (a === null || b === null) return null;
    if (opaque(a) && isPlain(b) && !marker(b)) return a;
    if (isPlain(a) && !marker(a) && opaque(b)) return b;
    if (isPlain(a) && isPlain(b) && !marker(a) && !marker(b))
        return Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, mergeValues(a[k], b[k])]));
    if (Array.isArray(a) && Array.isArray(b)) return a.map((x, i) => (b[i] === undefined ? x : mergeValues(x, b[i]))).concat(b.slice(a.length));
    return b !== undefined ? b : a;
}

const OPTIONS = { ecmaVersion: "latest", sourceType: "module", locations: true, allowHashBang: true, allowAwaitOutsideFunction: true, allowReturnOutsideFunction: true };

// One evaluator per tree: ctx = { root, parser, index (contract-inventory index), files }.
export function createEvaluator(ctx) {
    const modules = new Map();
    function load(rel) {
        if (modules.has(rel)) return modules.get(rel);
        let mod;
        try {
            const source = fs.readFileSync(path.join(ctx.root, rel), "utf8");
            const ast = ctx.parser.parse(source, OPTIONS);
            const scope = new Map();
            for (const node of ast.body) {
                const decl = node.type === "ExportNamedDeclaration" || node.type === "ExportDefaultDeclaration" ? (node.declaration ?? node) : node;
                if (decl.type === "FunctionDeclaration" && decl.id) scope.set(decl.id.name, { fn: decl });
                if (decl.type === "VariableDeclaration") for (const d of decl.declarations) if (d.id.type === "Identifier" && d.init) scope.set(d.id.name, { init: d.init });
                if (node.type === "ImportDeclaration" && /^\.\.?\//.test(node.source.value))
                    for (const s of node.specifiers)
                        scope.set(s.local.name, {
                            from: path.posix.normalize(path.posix.join(path.posix.dirname(rel), node.source.value)),
                            name: s.type === "ImportNamespaceSpecifier" ? "*" : (s.imported?.name ?? "default"),
                        });
            }
            const def = ast.body.find((n) => n.type === "ExportDefaultDeclaration")?.declaration;
            mod = { rel, source, scope, def: def?.type === "Identifier" ? scope.get(def.name) : def ? { fn: def } : null };
        } catch (error) {
            mod = { rel, error: error.message };
        }
        modules.set(rel, mod);
        return mod;
    }
    const where = (mod, node) => " at " + mod.rel + ":" + node.loc.start.line;
    const text = (mod, node) => mod.source.slice(node.start, node.end);
    const fnNode = (n) => n && ["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"].includes(n.type);

    // The export `name` of a file as a binding: { mod, fn } or { mod, init }; null when it is not there.
    function exported(rel, name) {
        const mod = load(rel);
        if (!mod || mod.error) return null;
        if (name === "default") return mod.def ? { mod, ...mod.def } : null;
        const b = mod.scope.get(name);
        return b ? { mod, ...b } : null;
    }
    function follow(binding, depth) {
        if (binding?.from) return follow(exported(binding.from, binding.name), depth);
        return binding;
    }

    // The value a function returns when it reads none of its parameters; opaque otherwise.
    function result(mod, fn, depth) {
        const params = new Set(fn.params.flatMap((p) => patternNames(p)));
        const locals = new Map();
        let ret = null;
        if (fn.body.type !== "BlockStatement") ret = fn.body;
        else
            for (const st of fn.body.body) {
                if (st.type === "VariableDeclaration") for (const d of st.declarations) locals.set(d, d);
                if (st.type === "ReturnStatement") ret = st.argument;
            }
        if (!ret) return { $opaque: "no top-level return" + where(mod, fn) };
        let reads = null;
        let nested = false;
        const mutated = new Set();
        ctx.parser.walk.fullAncestor(fn.body, (n, _s, anc) => {
            // A return or a parameter name inside a nested function belongs to that function.
            const inner = anc.filter((a) => a !== n && fnNode(a));
            if (n.type === "ReturnStatement" && inner.length === 0 && anc.some((a) => ["IfStatement", "SwitchStatement", "TryStatement"].includes(a.type))) nested = true;
            if (n.type === "Identifier" && params.has(n.name) && !inner.some((f) => f.params.flatMap((p) => patternNames(p)).includes(n.name))) reads = n.name;
            const target =
                n.type === "AssignmentExpression" ? n.left : n.type === "UpdateExpression" || (n.type === "UnaryExpression" && n.operator === "delete") ? n.argument : null;
            let root = target;
            while (root?.type === "MemberExpression") root = root.object;
            if (target?.type === "MemberExpression" && root?.type === "Identifier") mutated.add(root.name);
            if (n.type === "CallExpression" && n.callee.type === "MemberExpression" && n.callee.property.name === "assign" && n.arguments[0]?.type === "Identifier")
                mutated.add(n.arguments[0].name);
        });
        if (reads !== null) return { $opaque: "the value reads its parameter " + reads + where(mod, fn) };
        if (nested) return { $opaque: "a conditional return" + where(mod, fn) };
        const scope = new Map(mod.scope);
        for (const d of locals.keys()) {
            for (const name of patternNames(d.id))
                scope.set(name, mutated.has(name) || !d.init ? { opaque: "a binding without one literal value" + where(mod, d) } : { pattern: d.id, init: d.init, name });
        }
        return evaluate(mod, ret, scope, depth);
    }

    function call(mod, node, scope, depth) {
        const callee = node.callee;
        let target = null;
        if (callee.type === "Identifier") target = follow(scope.get(callee.name) ? { mod, ...scope.get(callee.name) } : null, depth);
        else if (callee.type === "MemberExpression" && !callee.computed) {
            const recv = callee.object;
            const name = callee.property.name;
            if (recv.type === "MemberExpression" && recv.object.type === "Identifier" && recv.object.name === "ß" && recv.property.name === "format") {
                const file = (ctx.index.folderFiles.get("format-templates") ?? []).find((f) => path.posix.basename(f).split(".")[0] === name && f.endsWith(".mjs"));
                target = file ? exported(file, "default") : null;
            } else if (recv.type === "MemberExpression" && !recv.computed && ["run", "fun"].includes(recv.property.name)) {
                const module = receiver(mod, recv.object);
                const file = module ? (ctx.index.wired.get(module + "\0" + recv.property.name + "\0" + name) ?? [])[0] : undefined;
                target = file ? exported(file, "default") : null;
            }
        }
        if (target?.init && fnNode(target.init)) target = { mod: target.mod, fn: target.init };
        if (!target?.fn) return { $opaque: "call " + text(mod, callee).slice(0, 60) + where(mod, node) };
        return result(target.mod, target.fn, depth + 1);
    }
    // The module a receiver names: this (own), this.ingress(ß.module.M), ß.ModuleManager.getModuleContext("M").
    function receiver(mod, node) {
        const own = mod.rel.split("/")[1]?.replace(/@(dev|prod)$/, "");
        if (node.type === "ThisExpression") return own;
        if (node.type !== "CallExpression" || node.callee.type !== "MemberExpression") return null;
        const arg = node.arguments[0];
        const { object, property } = node.callee;
        const ingress = property.name === "ingress" || (["declared", "extra"].includes(property.name) && object.property?.name === "ontest");
        if (ingress && arg?.type === "MemberExpression" && arg.object.property?.name === "module") return arg.property.name;
        if (node.callee.property.name === "getModuleContext" && arg?.type === "Literal") return String(arg.value).replace(/@(dev|prod)$/, "");
        return null;
    }

    function identifier(mod, node, scope, depth) {
        if (node.name === "undefined") return undefined;
        const b = scope.get(node.name);
        if (!b) return { $opaque: "identifier " + node.name + where(mod, node) };
        if (b.opaque) return { $opaque: b.opaque };
        if (b.from) {
            const t = follow(b, depth);
            if (!t) return { $opaque: "import " + node.name + where(mod, node) };
            return t.fn ? { $source: text(t.mod, t.fn) } : evaluate(t.mod, t.init, t.mod.scope, depth + 1);
        }
        if (b.fn) return { $source: text(mod, b.fn) };
        if (!b.pattern || b.pattern.type === "Identifier") return evaluate(mod, b.init, scope, depth + 1);
        // const { a, b: c } = <value>: the property of the evaluated value.
        const whole = evaluate(mod, b.init, scope, depth + 1);
        const prop = b.pattern.type === "ObjectPattern" ? b.pattern.properties.find((p) => p.value?.type === "Identifier" && p.value.name === b.name) : null;
        if (!prop || prop.computed || !isPlain(whole) || marker(whole)) return { $opaque: "destructured " + b.name + where(mod, node) };
        return whole[prop.key.name ?? prop.key.value];
    }

    function evaluate(mod, node, scope, depth = 0) {
        if (depth > DEPTH) return { $opaque: "evaluation depth" + where(mod, node) };
        switch (node.type) {
            case "Literal":
                return node.regex ? { $source: text(mod, node) } : node.value;
            case "TemplateLiteral":
                return node.expressions.length === 0 ? node.quasis[0].value.cooked : { $opaque: "template literal" + where(mod, node) };
            case "UnaryExpression": {
                const v = evaluate(mod, node.argument, scope, depth);
                if (node.operator === "-" && typeof v === "number") return -v;
                if (node.operator === "!" && !isPlain(v)) return !v;
                return { $opaque: "unary " + node.operator + where(mod, node) };
            }
            case "AwaitExpression":
                return evaluate(mod, node.argument, scope, depth);
            case "Identifier":
                return identifier(mod, node, scope, depth);
            case "FunctionExpression":
            case "ArrowFunctionExpression":
                return { $source: text(mod, node) };
            case "CallExpression":
                return call(mod, node, scope, depth);
            case "ArrayExpression": {
                const out = [];
                for (const el of node.elements) {
                    if (el?.type !== "SpreadElement") out.push(el ? evaluate(mod, el, scope, depth) : null);
                    else {
                        const v = evaluate(mod, el.argument, scope, depth);
                        if (!Array.isArray(v)) return { $opaque: "array spread" + where(mod, el) };
                        out.push(...v);
                    }
                }
                return out;
            }
            case "ObjectExpression": {
                const out = {};
                for (const p of node.properties) {
                    if (p.type === "SpreadElement") {
                        const v = evaluate(mod, p.argument, scope, depth);
                        if (!isPlain(v) || marker(v)) return { $opaque: "object spread" + where(mod, p) };
                        Object.assign(out, v);
                        continue;
                    }
                    const key = p.computed ? (p.key.type === "Literal" ? String(p.key.value) : null) : (p.key.name ?? String(p.key.value));
                    if (key === null) return { $opaque: "computed key" + where(mod, p) };
                    out[key] = p.method || p.kind !== "init" ? { $source: text(mod, p) } : evaluate(mod, p.value, scope, depth);
                }
                return out;
            }
            case "MemberExpression": {
                const v = evaluate(mod, node.object, scope, depth);
                const key = node.computed ? (node.property.type === "Literal" ? node.property.value : null) : node.property.name;
                if (key === null || !isPlain(v) || marker(v)) return { $opaque: "member " + text(mod, node).slice(0, 60) + where(mod, node) };
                return v[key];
            }
            default:
                return { $opaque: node.type + " " + text(mod, node).slice(0, 60) + where(mod, node) };
        }
    }

    // The value a file's default export returns (a definition, a seed module), or the file's own opaque reason.
    function evaluateExport(rel) {
        const mod = load(rel);
        if (!mod || mod.error) return { $opaque: "unreadable " + rel + (mod?.error ? ": " + mod.error : "") };
        const def = follow(mod.def ? { mod, ...mod.def } : null, 0);
        if (def?.fn && fnNode(def.fn)) return result(def.mod, def.fn, 0);
        if (def?.init && fnNode(def.init)) return result(def.mod, def.init, 0);
        if (def?.fn) return evaluate(def.mod, def.fn, def.mod.scope, 0);
        return { $opaque: "no default export function in " + rel };
    }
    const exportIndex = (rel) => {
        const b = exported(rel, "index");
        return b?.init?.type === "Literal" && typeof b.init.value === "number" ? b.init.value : undefined;
    };
    return { evaluateExport, exportIndex };
}
