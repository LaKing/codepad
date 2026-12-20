// @DOC Codemod: promote context-bearing ß.ModuleManager.getModuleContext("X")[.…] to this.ingress(ß.module.X)[.…] where `this` is the module context (nearest enclosing non-arrow function is an exported entry). Shrinks the getModuleContext kernel surface to genuine no-this sites. Dry-run unless {apply:true}.
/* global ß */
import fs from "node:fs";
import path from "node:path";

const IGNORE_DIRS = new Set(["node_modules", ".git", "var", "dist", ".cache", "uploads", "database-export", "fox-builds", "index"]);
const COLLECTION_RE = /-(general|loaders|modules)$/;
const SKIP = [/@boilerplate\/core\/module-manager\.mjs$/, /@boilerplate-loaders\/(run|fun|store|rpc|aid|hooks)\/module/, /@system-modules\/namespace-scan\//];

function entryKind(entry, full) {
    if (entry.isDirectory()) return "directory";
    if (entry.isFile()) return "file";
    if (!entry.isSymbolicLink()) return null;
    try {
        const target = fs.statSync(full);
        if (target.isDirectory()) return "directory";
        if (target.isFile()) return "file";
    } catch {
        return null;
    }
    return null;
}
function walkFiles(dir, out, visited = new Set()) {
    let real;
    try { real = fs.realpathSync(dir); } catch { return; }
    if (visited.has(real)) return;
    visited.add(real);
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
        if (e.name.startsWith(".") || IGNORE_DIRS.has(e.name)) continue;
        const full = path.join(dir, e.name);
        const kind = entryKind(e, full);
        if (kind === "directory") walkFiles(full, out, visited);
        else if (kind === "file" && full.endsWith(".mjs")) out.push(full);
    }
}
function moduleDirs(repositories) {
    const out = [];
    for (const repo of repositories) {
        let cols;
        try { cols = fs.readdirSync(repo, { withFileTypes: true }); } catch { continue; }
        for (const c of cols) {
            const cdir = path.join(repo, c.name);
            if (entryKind(c, cdir) !== "directory" || !COLLECTION_RE.test(c.name)) continue;
            let mods;
            try { mods = fs.readdirSync(cdir, { withFileTypes: true }); } catch { continue; }
            for (const m of mods) {
                const mdir = path.join(cdir, m.name);
                if (entryKind(m, mdir) === "directory") out.push({ owner: m.name, dir: mdir });
            }
        }
    }
    return out;
}
const isFunc = (t) => t === "FunctionDeclaration" || t === "FunctionExpression";
function isEntry(a, i) {
    const p = a[i - 1];
    if (!p) return false;
    if (p.type === "ExportDefaultDeclaration" || p.type === "ExportNamedDeclaration") return true;
    if (p.type === "VariableDeclarator" && a[i - 2]?.type === "VariableDeclaration" && a[i - 3]?.type === "ExportNamedDeclaration") return true;
    return false;
}
function thisIsContext(a) {
    for (let i = a.length - 1; i >= 0; i--) {
        if (a[i].type === "ArrowFunctionExpression") continue;
        if (isFunc(a[i].type)) return isEntry(a, i);
    }
    return false;
}
// `this` is the module context ONLY in module-definition files and loader-directory entries, where
// the loader provably binds it (validated by the migrate pass). Everywhere else — primitive ß.*.mjs
// bodies, db collection/document core (this = Document/Collection), and definition/pattern/selftest
// files invoked WITHOUT a context `this` (e.g. database-patterns calls `patterns[i]()` bare) — the
// export-rooted heuristic is true but `this` is NOT the context, so keep getModuleContext. Allowlist,
// not blocklist: be certain before promoting.
function contextBearing(file) {
    if (/\/module(@[a-z0-9-]+)?\.mjs$/.test(file)) return true;
    if (/\/(run|fun|store|hooks|aid|rpc)(@[a-z0-9-]+)?\//.test(file)) return true;
    if (/\.channel(@[a-z0-9-]+)?\//.test(file)) return true;
    return false;
}
const ident = (n) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(n);
const marker = (n) => (ident(n) ? "ß.module." + n : "ß.module[" + JSON.stringify(n) + "]");

// ß.ModuleManager.getModuleContext("X") CallExpression → "X" (literal), else null
function gmcTarget(node) {
    if (node.type !== "CallExpression") return null;
    const c = node.callee;
    if (c?.type !== "MemberExpression" || c.computed) return null;
    if (c.object?.type !== "MemberExpression" || c.object.object?.name !== "ß" || c.object.property?.name !== "ModuleManager") return null;
    if (c.property?.name !== "getModuleContext") return null;
    const arg = node.arguments?.[0];
    if (arg?.type === "Literal" && typeof arg.value === "string") return arg.value;
    return null;
}

export default async function promote({ apply = false } = {}) {
    const acornParse = ß.acorn.parse();
    const repositories = ß.isArray?.(ß.REPOSITORIES) ? ß.REPOSITORIES : [ß.CWD];
    const edits = [];
    let filesChanged = 0;
    let kept = 0; // getModuleContext sites correctly LEFT (no module context)

    for (const { owner, dir } of moduleDirs(repositories)) {
        const files = [];
        walkFiles(dir, files);
        for (const file of files) {
            if (SKIP.some((re) => re.test(file))) continue;
            let src;
            try { src = fs.readFileSync(file, "utf8"); } catch { continue; }
            if (!src.includes("getModuleContext")) continue;
            let ast;
            try { ast = acornParse(src, { ecmaVersion: "latest", sourceType: "module", locations: true }); } catch { continue; }

            const sites = [];
            (function walk(node, a) {
                if (!node || typeof node !== "object" || typeof node.type !== "string") return;
                const t = gmcTarget(node);
                if (t !== null && t !== owner) {
                    if (contextBearing(file) && thisIsContext(a)) sites.push({ start: node.start, end: node.end, after: "this.ingress(" + marker(t) + ")", before: src.slice(node.start, node.end) });
                    else kept++;
                }
                const next = a.concat(node);
                for (const k in node) {
                    if (k === "loc" || k === "start" || k === "end") continue;
                    const c = node[k];
                    if (Array.isArray(c)) { for (const x of c) walk(x, next); }
                    else if (c && typeof c === "object" && typeof c.type === "string") walk(c, next);
                }
            })(ast, []);

            if (!sites.length) continue;
            sites.sort((x, y) => y.start - x.start);
            let out = src;
            for (const s of sites) { out = out.slice(0, s.start) + s.after + out.slice(s.end); edits.push({ file: path.relative(ß.CWD, file), before: s.before, after: s.after }); }
            if (apply && out !== src) { fs.writeFileSync(file, out); filesChanged++; }
        }
    }
    return { apply, promoted: edits.length, keptAsGetModuleContext: kept, filesChanged: apply ? filesChanged : new Set(edits.map((e) => e.file)).size, files: [...new Set(edits.map((e) => e.file))].sort(), samples: edits.slice(0, 25).map((e) => e.before.slice(0, 50) + " => " + e.after + "  @" + e.file) };
}
