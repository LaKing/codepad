// @DOC Stores and serves index.html content per language
import { createHash } from "node:crypto";
import { promises as fs } from "fs";
import path from "path";

const build = ß.thread().roles?.servers?.build || "landingpage";

function getRoot(lang = "") {
    return path.join(ß.RUNTIME.index, build, lang);
}

function escapeHtml(value) {
    return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

function titleCase(value = "") {
    return String(value)
        .split(/[-_]+/)
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(" ");
}

function siteTitle() {
    const name = String(ß.NAME || "").trim();
    const hostname = String(ß.HOSTNAME || "").trim();
    if (!name) return hostname || "Boilerplate";
    if (!hostname) return name;

    const labels = hostname.split(".").filter(Boolean);
    const index = labels.findIndex((label) => label.toLowerCase() === name.toLowerCase());
    if (index >= 0 && labels.length > index + 1) return [name, ...labels.slice(index + 1)].join(".");

    return name;
}

function defaultTitle() {
    const thread = ß.thread.persona() === "landingpage" ? "" : ß.thread.persona();
    return [siteTitle(), titleCase(thread || (build === "landingpage" ? "" : build))]
        .filter(Boolean)
        .join(" ");
}

function applyDefaultTitle(html) {
    const title = escapeHtml(defaultTitle());
    if (/<title>[^<]*<\/title>/i.test(html)) return html.replace(/<title>[^<]*<\/title>/i, `<title>${title}</title>`);
    return html.replace(/<\/head>/i, `        <title>${title}</title>\n    </head>`);
}

const indexMap = new Map();
const buildListeners = [];
const NOINDEX200 = typeof ß.getNoIndexHtml200 === "function"
    ? ß.getNoIndexHtml200(build)
    : `<!DOCTYPE html><html><head><title>${build}</title></head><body>No index page</body></html>`;

// Transform functions registered by modules to post-process index HTML
const transforms = [applyDefaultTitle];

export function builds() {
    const result = {};
    for (const [lang, page] of indexMap) if (page.id) result[lang] = page.id;
    return result;
}

export function onBuild(fn) {
    buildListeners.push(fn);
}

// A live swap can fall between the two reads. Only advertise a manifest that describes this exact entry document.
async function buildId(root, lang, html) {
    try {
        const manifest = JSON.parse(await fs.readFile(path.join(root, ".build-manifest.json"), "utf8"));
        if (manifest.buildname !== build || manifest.lang !== lang || typeof manifest.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(manifest.fingerprint)) return null;
        const entry = manifest.outputs.find((file) => file.path === "index.html");
        if (entry?.sha256 === createHash("sha256").update(html).digest("hex")) return manifest.fingerprint;
    } catch {
        // An older build can still serve its page without a manifest.
    }
    return null;
}

export async function init(lang) {
    try {
        const root = getRoot(lang);
        const indexFile = path.join(root, "index.html");
        let content = await fs.readFile(indexFile, "utf8");
        const id = await buildId(root, lang, content);
        for (const fn of transforms) content = fn(content, lang);
        const changed = id && id !== indexMap.get(lang)?.id;
        indexMap.set(lang, { html: content, id });
        if (changed) for (const notify of buildListeners) notify(builds());
    } catch (e) {
        ß.err("Missing index.html for " + lang);
        đ(e);
    }
}

ß.on("index:init", init);

// Boot-time self-load: cache every language already built on disk. The
// builder's index:init emit is lost when this thread forks after the build
// (the master drops targeted IPC to not-yet-forked threads, and
// dependency-gated threads fork late), so disk is the authoritative initial
// source; index:init remains the live-refresh path for rebuilds.
export async function initFromDisk() {
    let entries;
    try {
        entries = await fs.readdir(getRoot(), { withFileTypes: true });
    } catch {
        // no build output yet — the builder will emit index:init after building
        return [];
    }
    const loaded = [];
    for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const lang = entry.name;
        try {
            await fs.access(path.join(getRoot(lang), "index.html"));
        } catch {
            continue;
        }
        await init(lang);
        if (indexMap.has(lang)) loaded.push(lang);
    }
    return loaded;
}

export function languages() {
    return [...indexMap.keys()];
}

export function html(lang) {
    return indexMap.get(lang)?.html || NOINDEX200;
}

export function transform(fn) {
    transforms.push(fn);
}
