// @DOC Namespace-map line for a fun/run/store/commands/rpc file: its callable forms (own module and cross-module), named exports and scope.
// Pure helpers for run/generateNamespaceMap.mjs, imported by selftest@worker/namespace-map-callable-forms.mjs too.
//
// Decision: the per-module loader roots ß.fun/ß.run/ß.store/ß.rpc are closed (no per-module buckets), so a map
// that printed `ß.<kind>.<module>.<name>` taught an `undefined` name. The two forms printed here are the only ones
// the loaders and namespace-scan accept: `this.<kind>.<name>` inside the owning module, and
// `this.ingress(ß.module.<module>).<kind>.<name>` from another module.

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

// Pitfall: ß.acorn.parse() hands back acorn's raw parse with no defaults. Without sourceType "module" every file
// holding an import or export fails to parse, and every entry would read "exports: (unparsed)".
const PARSE_OPTIONS = { ecmaVersion: "latest", sourceType: "module" };

// The file's top-level named exports, sorted; `default` is left out (it is the entry itself). `export * from` is
// listed as "*". Destructuring declarators (`export const { a } = …`) are not unpacked: no loader file uses one.
// Returns null when the source does not parse, so the caller can say so instead of claiming "no exports".
export function namedExports(source, parse) {
    let ast;
    try {
        ast = parse(source, PARSE_OPTIONS);
    } catch {
        return null;
    }
    const names = new Set();
    for (const node of ast.body) {
        if (node.type === "ExportAllDeclaration") names.add(node.exported ? (node.exported.name ?? node.exported.value) : "*");
        if (node.type !== "ExportNamedDeclaration") continue;
        const d = node.declaration;
        if (d && (d.type === "FunctionDeclaration" || d.type === "ClassDeclaration")) names.add(d.id.name);
        if (d && d.type === "VariableDeclaration") for (const v of d.declarations) if (v.id.type === "Identifier") names.add(v.id.name);
        for (const s of node.specifiers ?? []) names.add(s.exported.name ?? s.exported.value);
    }
    names.delete("default");
    return [...names].sort();
}

// `ß.module.<m>`, or `ß.module["<m>"]` where the module name is no JS identifier (`document-id`).
export function moduleRef(module) {
    return IDENTIFIER.test(module) ? "ß.module." + module : "ß.module[" + JSON.stringify(module) + "]";
}

// One map line. The name column (before the first " — ") carries both callable forms, so a grep for the module
// name or for the item name finds it; scope is the thread/role target, empty = every thread.
export function loaderLine({ kind, module, item, exports, scope, file, doc }) {
    let line = "- `this." + kind + "." + item + "` · `this.ingress(" + moduleRef(module) + ")." + kind + "." + item + "`";
    if (scope) line += " (" + scope + ")";
    if (exports === null) line += " — exports: (unparsed)";
    else if (exports.length > 0) line += " — exports: " + exports.map((e) => "`" + e + "`").join(", ");
    return line + " — " + file + (doc ? " — " + doc : "");
}
