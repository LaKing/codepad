// @DOC Codemod: rewrite bare cross-module ß.run/fun/store.X consumers to this.ingress(ß.module.X) (context) or ß.ModuleManager.getModuleContext("X") (non-context/blocked). Dry-run unless {apply:true}.
/* global ß */
import fs from "node:fs";
import path from "node:path";

const KINDS = new Set(["run", "fun", "store"]); // rpc has 0 business consumers; aid is data-driven (resolveRunner/listSurface)
const IGNORE_DIRS = new Set(["node_modules", ".git", "var", "dist", ".cache", "uploads", "database-export", "fox-builds", "index"]);
const COLLECTION_RE = /-(general|loaders|modules)$/;
// Files that ARE the new system / loaders — never rewrite these.
const SKIP = [
    /@boilerplate\/core\/module-manager\.mjs$/,
    /@boilerplate-loaders\/(run|fun|store|rpc|aid|hooks)\/module/,
    /@system-modules\/namespace-scan\//,
];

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

function buildModuleMap(repositories) {
    const map = new Map();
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
                if (entryKind(m, mdir) === "directory") map.set(m.name, { collection: c.name, dir: mdir });
            }
        }
    }
    return map;
}

function contextBearing(file) {
    if (/\/ß\.[^/]+\.mjs$/.test(file)) return false;
    if (/\/(collection|document)\//.test(file)) return false;
    return true;
}

// Walk tracking non-arrow function nesting depth: depth 1 == directly inside the top-level
// exported function (this == module context). depth 0 == ESM module top level (this undefined).
// depth >= 2 == nested non-arrow function (this rebound). Arrows do NOT increment (this inherits).
function walk(node, depth, visit) {
    if (!node || typeof node !== "object" || typeof node.type !== "string") return;
    visit(node, depth);
    const childDepth = (node.type === "FunctionDeclaration" || node.type === "FunctionExpression") ? depth + 1 : depth;
    for (const k in node) {
        if (k === "loc" || k === "start" || k === "end") continue;
        const c = node[k];
        if (Array.isArray(c)) { for (const x of c) walk(x, childDepth, visit); }
        else if (c && typeof c === "object" && typeof c.type === "string") walk(c, childDepth, visit);
    }
}

const ident = (n) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(n);
const moduleMarker = (n) => (ident(n) ? "ß.module." + n : 'ß.module[' + JSON.stringify(n) + "]");
const ingressProp = (n) => (ident(n) ? "this.ingress." + n : "this.ingress[" + JSON.stringify(n) + "]");

function newPrefix({ kind, target, soft, ctx }) {
    if (ctx && !soft) return "this.ingress(" + moduleMarker(target) + ")." + kind;
    if (ctx && soft) return ingressProp(target) + "?." + kind;
    if (!soft) return 'ß.ModuleManager.getModuleContext(' + JSON.stringify(target) + ")." + kind;
    return 'ß.ModuleManager.getModuleContext(' + JSON.stringify(target) + ")?." + kind;
}

export default async function migrate({ apply = false, filter = null } = {}) {
    const acornParse = ß.acorn.parse();
    const repositories = ß.isArray?.(ß.REPOSITORIES) ? ß.REPOSITORIES : [ß.CWD];
    const moduleMap = buildModuleMap(repositories);

    const edits = []; // { file, line, owner, kind, target, soft, ctx, before, after }
    const skippedDynamic = [];
    let filesChanged = 0;
    let parseErrors = 0;

    for (const [owner, info] of moduleMap) {
        if (filter && owner !== filter && info.collection !== filter) continue;
        const files = [];
        walkFiles(info.dir, files);
        for (const file of files) {
            if (SKIP.some((re) => re.test(file))) continue;
            let src;
            try { src = fs.readFileSync(file, "utf8"); } catch { continue; }
            let ast;
            try { ast = acornParse(src, { ecmaVersion: "latest", sourceType: "module", locations: true }); } catch { parseErrors++; continue; }

            const sites = [];
            walk(ast, 0, (node, depth) => {
                if (node.type === "MemberExpression"
                    && node.object?.type === "MemberExpression"
                    && node.object.object?.type === "Identifier" && node.object.object.name === "ß"
                    && node.object.property?.type === "Identifier" && KINDS.has(node.object.property.name)
                    && !node.object.computed) {
                    const kind = node.object.property.name;
                    let target;
                    if (!node.computed && node.property?.type === "Identifier") target = node.property.name;
                    else if (node.computed && node.property?.type === "Literal" && typeof node.property.value === "string") target = node.property.value;
                    else { skippedDynamic.push({ file: path.relative(ß.CWD, file), line: node.loc?.start.line, kind }); return; }
                    if (target === owner || !moduleMap.has(target)) return; // self / unknown — leave
                    const soft = node.optional === true || src.slice(node.end, node.end + 2) === "?.";
                    const ctx = contextBearing(file) && depth === 1;
                    sites.push({ start: node.start, end: node.end, kind, target, soft, ctx, line: node.loc?.start.line });
                }
            });

            if (sites.length === 0) continue;

            // apply edits back-to-front so offsets stay valid
            sites.sort((a, b) => b.start - a.start);
            let out = src;
            for (const s of sites) {
                const before = src.slice(s.start, s.end);
                const after = newPrefix(s);
                out = out.slice(0, s.start) + after + out.slice(s.end);
                edits.push({ file: path.relative(ß.CWD, file), line: s.line, owner, kind: s.kind, target: s.target, soft: s.soft, ctx: s.ctx, before, after });
            }
            if (apply && out !== src) { fs.writeFileSync(file, out); filesChanged++; }
        }
    }

    const summary = {
        apply, filter,
        edits: edits.length,
        filesChanged: apply ? filesChanged : new Set(edits.map((e) => e.file)).size,
        toIngress: edits.filter((e) => e.ctx).length,
        toGetModuleContext: edits.filter((e) => !e.ctx).length,
        soft: edits.filter((e) => e.soft).length,
        parseErrors,
        skippedDynamic: skippedDynamic.length,
        byTarget: edits.reduce((o, e) => { o[e.target] = (o[e.target] || 0) + 1; return o; }, {}),
    };
    return { summary, edits };
}
