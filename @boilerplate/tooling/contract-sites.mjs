// @DOC Contract sites of one file: the RPC callers and handlers, IPC emitters and listeners, ChannelIO servers and clients it holds, the references its closure follows, and its @contract tags.
//
// contract-inventory.mjs calls fileSites() for every module file. Path rules need no parse; an .mjs/.js file is read
// through the framework's acorn (loadParser in import-specifiers.mjs). The receivers mirror how the loaders wire a
// module: this.rpc (own module, @boilerplate-loaders/rpc/module.mjs), this.ingress(ß.module.M), and
// ß.ModuleManager.getModuleContext("M"). Anything else is returned as unresolved with its line, never dropped.
// It also returns the database definition edges of format-sites.mjs and the data reads of data-access.mjs. Rules and syntax:
// @boilerplate/documentation/rollout-contracts.md and format-contracts.md.
import { scanDataAccess } from "./data-access.mjs";
import { scanFormatEdges } from "./format-sites.mjs";

const RPC_DIR = /^rpc(@.+)?$/;
const SERVER_DIR = /^(channel(@.+)?|.+\.channel|socket|.+\.socket)$/;
const CLIENT_DIR = /^(vue(@.+)?|.+\.vue)$/;
const WIRED = new Set(["fun", "run", "store", "commands"]);
const TAG = /\/\/\s*@contract(-compat|-external)?\s+((?:rpc|ipc|channel):\S+)\s+(\S+)(.*)$/;
const NONE = /\/\/\s*@contract-none\s+\S/;
const VUE_IMPORT = /\bimport\s+(?:[^"';]*?\bfrom\s+)?["'](\.{1,2}\/[^"']+)["']/g;

// A module's identity drops the folder's mode suffix (tester@dev is ß.module.tester).
export const moduleName = (folder) => folder.replace(/@(dev|prod)$/, "");
const baseName = (leaf) => leaf.replace(/\.(mjs|vue)$/, "").split("@")[0];

// Sites a path alone defines: an rpc handler, a channel server, a Vue client. Also used for removed paths.
export function pathSite(rel) {
    const segs = rel.split("/");
    if (segs.length !== 4) return null;
    const [, folder, dir, leaf] = segs;
    const module = moduleName(folder);
    if (RPC_DIR.test(dir) && leaf.endsWith(".mjs"))
        return { kind: "rpc", id: "rpc:" + module + "/" + baseName(leaf), side: "handler", file: rel, line: 1, routing: dir + "/" + leaf };
    if (SERVER_DIR.test(dir) && leaf.endsWith(".mjs")) return { kind: "channel", id: "channel:" + module + "/" + baseName(leaf), side: "server", file: rel, line: 1, routing: dir };
    if (CLIENT_DIR.test(dir) && leaf.endsWith(".vue")) return { kind: "channel", id: "channel:" + module + "/" + baseName(leaf), side: "client", file: rel, line: 1, routing: dir };
    return null;
}

const isIdent = (node, name) => node?.type === "Identifier" && node.name === name;
const propName = (node) => (node.computed ? (node.property.type === "Literal" && typeof node.property.value === "string" ? node.property.value : null) : node.property.name);
const literal = (node) => (node?.type === "Literal" && typeof node.value === "string" ? node.value : null);

// The module a receiver expression stands for: own (this or an alias of it), a named module, or undefined.
function receiverModule(node, own, aliases) {
    if (node?.type === "ChainExpression") node = node.expression;
    if (node?.type === "ThisExpression") return own;
    if (node?.type === "Identifier") return aliases.get(node.name);
    if (node?.type !== "CallExpression" || node.callee.type !== "MemberExpression") return undefined;
    const method = propName(node.callee);
    const arg = node.arguments[0];
    if (method === "impose") return receiverModule(arg, own, aliases);
    const ingress = method === "ingress" || ((method === "declared" || method === "extra") && node.callee.object.type === "MemberExpression" && propName(node.callee.object) === "ontest");
    if (ingress && arg?.type === "MemberExpression" && arg.object.type === "MemberExpression" && isIdent(arg.object.object, "ß") && propName(arg.object) === "module") {
        const name = propName(arg);
        return name === null ? null : moduleName(name);
    }
    if (method === "getModuleContext" && literal(arg) !== null) return moduleName(literal(arg));
    return undefined;
}

// What follows <recv>.rpc.<name>: a thread, the local call, a computed target, the aggregate call or a plain access.
function targetOf(member, ancestors) {
    const parent = ancestors[ancestors.length - 2];
    if (parent?.type === "CallExpression" && parent.callee === member) return "aggregate";
    if (parent?.type !== "MemberExpression" || parent.object !== member) return "access";
    if (!parent.computed) return parent.property.name;
    if (literal(parent.property) !== null) return literal(parent.property);
    const p = parent.property;
    return p.type === "MemberExpression" && isIdent(p.object, "ß") && propName(p) === "THREAD" ? "local" : "computed";
}

function rootIsSigma(node) {
    while (node?.type === "MemberExpression" || node?.type === "ChainExpression") node = node.type === "ChainExpression" ? node.expression : node.object;
    return isIdent(node, "ß");
}

const optionalChain = (member, ancestors) => member.optional || member.object.optional || ancestors.slice(0, -1).some((n) => n.optional === true);

function scanAst(parser, rel, source, out) {
    const [, folder] = rel.split("/");
    const own = moduleName(folder);
    const ast = parser.parse(source, {
        ecmaVersion: "latest",
        sourceType: "module",
        locations: true,
        allowHashBang: true,
        allowAwaitOutsideFunction: true,
        allowReturnOutsideFunction: true,
    });
    scanFormatEdges(parser, ast, rel, out);
    scanDataAccess(parser, ast, out);
    const aliases = new Map();
    parser.walk.full(ast, (node) => {
        if (node.type !== "VariableDeclarator" || node.id.type !== "Identifier" || !node.init) return;
        const m = receiverModule(node.init, own, aliases);
        if (m !== undefined) aliases.set(node.id.name, m);
    });
    const site = (kind, id, side, node, extra) => out.sites.push({ kind, id, side, file: rel, line: node.loc.start.line, ...extra });
    parser.walk.fullAncestor(ast, (node, _state, ancestors) => {
        const line = node.loc.start.line;
        if (node.type === "ImportDeclaration" || node.type === "ExportAllDeclaration" || node.type === "ExportNamedDeclaration") {
            if (node.source && literal(node.source) !== null) out.imports.push(literal(node.source));
            return;
        }
        if (node.type === "MemberExpression" && isIdent(node.object, "ß") && !node.computed) out.globals.add(node.property.name);
        if (node.type === "MemberExpression" && node.object.type === "MemberExpression" && !node.object.computed) {
            const via = node.object.property.name;
            const recv = node.object.object;
            // ß.rpc is the closed root and ß.config.rpc a settings namespace: no operation hangs below ß. The rpc
            // transport's own files read error.rpc descriptors, which are not operations either.
            if (rootIsSigma(recv) || (via === "rpc" && rel.startsWith("@boilerplate-loaders/rpc/"))) return;
            const name = propName(node);
            if (via === "rpc") {
                const module = receiverModule(recv, own, aliases);
                if (name !== null && name.startsWith("_")) return;
                if (module === undefined || name === null)
                    return out.unresolved.push({
                        kind: "rpc",
                        file: rel,
                        line,
                        reason: module === undefined ? "rpc accessor on a receiver that names no module" : "computed rpc operation name",
                    });
                return site("rpc", "rpc:" + module + "/" + name, "caller", node, { target: targetOf(node, ancestors), optional: optionalChain(node, ancestors) });
            }
            if (WIRED.has(via) && name !== null) {
                const module = receiverModule(recv, own, aliases);
                if (module !== undefined) out.wiring.push({ module, kind: via, name });
            }
            return;
        }
        if (node.type !== "CallExpression" || node.callee.type !== "MemberExpression") return;
        const callee = node.callee;
        const method = propName(callee);
        const direct = isIdent(callee.object, "ß") && ["emit", "broadcast", "on"].includes(method);
        const to =
            method === "emit" &&
            callee.object.type === "CallExpression" &&
            callee.object.callee.type === "MemberExpression" &&
            isIdent(callee.object.callee.object, "ß") &&
            propName(callee.object.callee) === "to";
        if (!direct && !to) return;
        const event = literal(node.arguments[0]);
        if (event === null) return out.unresolved.push({ kind: "ipc", file: rel, line, reason: "ß." + (to ? "to().emit" : method) + " with a computed event name" });
        const routing = to ? "to(" + (literal(callee.object.arguments[0]) ?? "computed") + ")" : method;
        site("ipc", "ipc:" + event, method === "on" ? "listener" : "emitter", node, { routing });
    });
}

// Tags: '// @contract <id> <side>' declares a site on its own line (or the line the run of tags stands above);
// '-compat <id> <direction> from=<hex>[,<hex>]' is evidence; '-external <id> required <who>' a client set.
function scanTags(rel, lines, out) {
    lines.forEach((text, index) => {
        const tag = TAG.exec(text);
        if (!tag) return;
        const [, variant, id, word, rest] = tag;
        const line = index + 1;
        if (variant === undefined) out.sites.push({ kind: id.split(":")[0], id, side: word, file: rel, line, declared: true });
        else if (variant === "-compat") out.compat.push({ id, direction: word, from: (/from=(\S+)/.exec(rest)?.[1] ?? "").split(",").filter(Boolean), file: rel, line });
        else if (word === "required") out.external.push({ id, who: rest.trim(), file: rel, line });
    });
}

// The lines a run of @contract tags covers: each tag's own line and the first line after the run. A
// '// @contract-none <reason>' line covers itself and the next line: an access there names no operation.
function coveredLines(lines) {
    const covered = new Set();
    for (let i = 0; i < lines.length; i++) {
        if (NONE.test(lines[i])) covered.add(i + 1).add(i + 2);
        if (!TAG.test(lines[i]) || /@contract-/.test(lines[i])) continue;
        covered.add(i + 1);
        let j = i + 1;
        while (j < lines.length && TAG.test(lines[j]) && !/@contract-/.test(lines[j])) j++;
        covered.add(j + 1);
    }
    return covered;
}

// One file: { sites, unresolved, imports, wiring, globals, compat, external } and, for a parsed file, the format-sites.mjs
// edges (hooks, assigns, folders, modules, open, dbSites) and dataAccess. Throws the parser's SyntaxError.
export function fileSites(parser, rel, source) {
    const out = { sites: [], unresolved: [], imports: [], wiring: [], globals: new Set(), compat: [], external: [] };
    const bySite = pathSite(rel);
    if (bySite) out.sites.push(bySite);
    const lines = source.split("\n");
    if (rel.endsWith(".vue")) for (const [, spec] of source.matchAll(VUE_IMPORT)) out.imports.push(spec);
    else if (/\.(mjs|js)$/.test(rel)) scanAst(parser, rel, source, out);
    scanTags(rel, lines, out);
    const covered = coveredLines(lines);
    out.unresolved = out.unresolved.filter((u) => !covered.has(u.line));
    return out;
}
