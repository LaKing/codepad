// @DOC Generates the ß-namespace map: every loader-wired name (fun/run/store/commands/rpc in their callable forms with named
// exports, ß.config/aid, hooks, timers), core ß.* globals, channel handlers, Vue components, collection definitions and
// document-seed directories mapped to source file, scope (thread/build/pattern) and @DOC line.
// Derived from the same directory conventions the loaders use, so it cannot drift from reality.
// The doctag thread writes the result to runtime/application-documentation/namespace-map.md for LLM session kickstart.
import { promises as fs } from "node:fs";
import path from "node:path";
import { loaderLine, namedExports } from "../include/loaderEntry.mjs";

const LOADER_RE = /^(fun|run|store|commands|rpc|config|aid)(?:@(.+))?$/;
const HOOKS_RE = /^hooks(?:@(.+))?$/;
const TIMERS_RE = /^timers(?:@(.+))?$/;
const CHANNEL_RE = /^(?:(.+)\.)?(channel|socket)(?:@(.+))?$/;
const VUE_RE = /^(?:(.+)\.)?vue$/;

export default async function () {
    function rel(p) {
        return path.relative(ß.CWD, p);
    }

    async function firstDocLine(file) {
        try {
            const content = await fs.readFile(file, "utf8");
            const head = content.split("\n").slice(0, 5).join("\n");
            const m = head.match(/@DOC\s+([^\n]*)/);
            if (!m) return "";
            // trimEnd AFTER the cut: a 120-character truncation that lands on a
            // space would otherwise emit a trailing blank into the generated
            // map, which `git diff --check` reports on every regeneration.
            return m[1]
                .replace(/\*\/.*$/, "")
                .trim()
                .substring(0, 120)
                .trimEnd();
        } catch {
            return "";
        }
    }

    async function listFiles(dir, ext) {
        try {
            const dirents = await fs.readdir(dir, { withFileTypes: true });
            return dirents.filter((d) => d.isFile() && d.name.endsWith(ext)).map((d) => d.name);
        } catch {
            return [];
        }
    }

    async function walkFiles(dir, ext, found = []) {
        let dirents;
        try {
            dirents = await fs.readdir(dir, { withFileTypes: true });
        } catch {
            return found;
        }
        for (const d of dirents) {
            if (d.name === "node_modules") continue;
            const p = path.join(dir, d.name);
            if (d.isDirectory()) await walkFiles(p, ext, found);
            else if (d.name.endsWith(ext)) found.push(p);
        }
        return found;
    }

    // name@thread.mjs → { name, thread }
    function splitThread(basename) {
        const m = basename.match(/^(.+)@(.+)$/);
        return m ? { name: m[1], thread: m[2] } : { name: basename, thread: "" };
    }

    const entries = []; // { kind, name, scope, file, doc }; fun/run/store/commands/rpc also { module, item, exports }
    const CALLABLE = new Set(["fun", "run", "store", "commands", "rpc"]);
    const parse = ß.acorn.parse();

    async function add(kind, name, scope, file) {
        entries.push({ kind, name, scope, file: rel(file), doc: await firstDocLine(file) });
    }

    // Known pattern names: the database-patterns loader module's patterns/ directory
    // plus any module-contributed database-patterns/ folder.
    const patternNames = new Set();
    for (const f of await listFiles(path.join(ß.CWD, "@boilerplate-loaders/database-patterns/patterns"), ".mjs")) patternNames.add(f.replace(/\.mjs$/, ""));

    const modules = ß.ModuleManager.listModules();
    for (const module of modules) {
        const context = ß.ModuleManager.getModuleContext(module);
        const base = path.join(context.repository, context.collection, module);
        for (const f of await listFiles(path.join(base, "database-patterns"), ".mjs")) patternNames.add(f.replace(/\.mjs$/, ""));
    }

    for (const module of modules) {
        const context = ß.ModuleManager.getModuleContext(module);
        const base = path.join(context.repository, context.collection, module);

        // Top-level files: ß.*.mjs globals and threads.mjs
        for (const f of await listFiles(base, ".mjs")) {
            if (f.startsWith("ß.")) {
                const { name, thread } = splitThread(f.replace(/^ß\./, "").replace(/\.mjs$/, ""));
                await add("global", "ß." + name, thread, path.join(base, f));
            }
            if (f === "threads.mjs") await add("threads", module, "", path.join(base, f));
        }

        for (const folder of context.folders) {
            const dir = path.join(base, folder);
            let m;

            if ((m = folder.match(LOADER_RE))) {
                const [, kind, folderThread] = m;
                for (const f of await listFiles(dir, ".mjs")) {
                    const { name, thread } = splitThread(f.replace(/\.mjs$/, ""));
                    const file = path.join(dir, f);
                    if (!CALLABLE.has(kind)) {
                        await add(kind, `ß.${kind}.${module}.${name}`, thread || folderThread || "", file);
                        continue;
                    }
                    // name is the sort key that groups a module's items; the printed line comes from loaderLine.
                    // A command's named exports (inputSchema, preview, execute) are read by its loader and are not callable by name.
                    const exports = kind === "commands" ? [] : namedExports(await fs.readFile(file, "utf8").catch(() => ""), parse);
                    const scope = thread || folderThread || "";
                    entries.push({ kind, name: module + "/" + name, module, item: name, exports, scope, file: rel(file), doc: await firstDocLine(file) });
                }
            } else if ((m = folder.match(HOOKS_RE))) {
                const folderThread = m[1] || "";
                for (const f of await listFiles(dir, ".mjs")) {
                    const { name, thread } = splitThread(f.replace(/\.mjs$/, ""));
                    await add("hook", "ß.hooks." + name.split(".")[0], thread || folderThread, path.join(dir, f));
                }
            } else if ((m = folder.match(TIMERS_RE))) {
                const folderThread = m[1] || "";
                for (const f of await listFiles(dir, ".mjs")) {
                    const { name, thread } = splitThread(f.replace(/\.mjs$/, ""));
                    await add("timer", name, thread || folderThread, path.join(dir, f));
                }
            } else if ((m = folder.match(CHANNEL_RE)) && (m[2] === "channel" || m[2] === "socket")) {
                const build = m[1] || "all";
                for (const f of await listFiles(dir, ".mjs")) {
                    await add("channel", `${module}/${f.split(".")[0]}`, build, path.join(dir, f));
                }
            } else if ((m = folder.match(VUE_RE))) {
                const build = m[1] || "all";
                for (const p of await walkFiles(dir, ".vue")) {
                    await add("component", `@/${module}/${path.relative(dir, p)}`, build, p);
                }
                for (const p of await walkFiles(dir, ".mjs")) {
                    await add("frontend", `@/${module}/${path.relative(dir, p)}`, build, p);
                }
            } else if (patternNames.has(folder)) {
                for (const f of await listFiles(dir, ".mjs")) {
                    await add("collection", f.replace(/\.mjs$/, ""), folder, path.join(dir, f));
                }
            } else if (folder === "documents") {
                let dirents = [];
                try {
                    dirents = await fs.readdir(dir, { withFileTypes: true });
                } catch {
                    /* unreadable documents dir — skip */
                }
                for (const d of dirents.filter((x) => x.isDirectory())) {
                    entries.push({ kind: "seeds", name: d.name, scope: module, file: rel(path.join(dir, d.name)), doc: "" });
                }
            }
        }
    }

    // The @boilerplate core is not a module — scan it for ß.*.mjs globals directly.
    for (const p of await walkFiles(path.join(ß.CWD, "@boilerplate"), ".mjs")) {
        const f = path.basename(p);
        if (!f.startsWith("ß.")) continue;
        const { name, thread } = splitThread(f.replace(/^ß\./, "").replace(/\.mjs$/, ""));
        await add("global", "ß." + name, thread, p);
    }

    const sections = [
        ["global", "Globals (`ß.*`)"],
        ["fun", "Sync functions (`fun/` — own `this.fun.<name>`, cross-module `this.ingress(ß.module.<module>).fun.<name>`)"],
        ["run", "Async procedures (`run/` — own `this.run.<name>`, cross-module `this.ingress(ß.module.<module>).run.<name>`)"],
        ["store", "Stores (`store/` — own `this.store.<name>.<export>`, cross-module `this.ingress(ß.module.<module>).store.<name>.<export>`)"],
        ["commands", "Commands (`commands/` — own `this.commands.<name>(input, expect)`, cross-module `this.ingress(ß.module.<module>).commands.<name>(input, expect)`)"],
        ["rpc", "RPC endpoints (`rpc/` — own `this.rpc.<name>()`, cross-module `this.ingress(ß.module.<module>).rpc.<name>()`, one thread `.rpc.<name>.<thread>()`)"],
        ["config", "Config definitions (`ß.config.*`)"],
        ["aid", "AI/MCP aids (`ß.aid.*`)"],
        ["hook", "Hooks (`ß.hooks.*` — name → contributors)"],
        ["timer", "Timers"],
        ["channel", "Channel handlers (module/channel — pairs with the Vue component of the same name)"],
        ["collection", "Collection definitions (scope = pattern)"],
        ["seeds", "Document seed directories (db.collection — scope = module)"],
        ["component", "Vue components (import alias — scope = build)"],
        ["frontend", "Frontend .mjs (import alias — scope = build)"],
    ];

    let md = "# ß Namespace Map\n\n";
    md += "Auto-generated by the doctag thread from the same directory conventions the\n";
    md += "loaders use — do not edit; regenerate by restarting. One line per name:\n";
    md += "`name` (scope) — source file — @DOC description. Scope is the thread target,\n";
    md += "build, or pattern; empty scope = all threads.\n\n";
    md += "fun/run/store/commands/rpc entries show their callable forms: `this.<kind>.<name>` inside the\n";
    md += "owning module · `this.ingress(ß.module.<module>).<kind>.<name>` from another one. The bare\n";
    md += "`ß.fun`, `ß.run`, `ß.store` and `ß.rpc` roots are closed and hold no per-module names.\n";
    md += "`exports:` lists the file's named exports: for fun/run/store each is callable as\n";
    md += "`.<name>.<export>`; in rpc/ a named export is a handler declaration (`system`).\n";
    md += "A commands entry lists none: the loader reads its exports, callers use the entry itself.\n\n";
    md += "Grep this file for a module name, an item name, any `ß.` global, hook, channel,\n";
    md += "component, or collection to find its source file without searching the codebase.\n";

    for (const [kind, title] of sections) {
        const list = entries.filter((e) => e.kind === kind).sort((a, b) => (a.name + a.file).localeCompare(b.name + b.file));
        if (list.length === 0) continue;
        md += `\n## ${title} — ${list.length}\n\n`;
        for (const e of list) {
            if (CALLABLE.has(kind)) md += loaderLine(e) + "\n";
            else md += `- \`${e.name}\`${e.scope ? " (" + e.scope + ")" : ""} — ${e.file}${e.doc ? " — " + e.doc : ""}\n`;
        }
    }

    return { md, count: entries.length };
}
