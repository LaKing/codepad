// @DOC Serves SPA index.html based on language preference
import { promises as fs } from "fs";
import path from "path";

// Fastify's `*` parameter retains the request's leading slash. Filesystem and
// @fastify/static roots need a relative path: path.resolve(root, "/assets/x")
// would discard root altogether. Keep this one normalization shared by the
// file-decision and sendFile paths so they cannot disagree.
export function relativeUri(uri) {
    return typeof uri === "string" ? uri.replace(/^\/+/, "") : "";
}

// Does an actual file sit at this URI? Advisory ONLY: sendFile still performs its own
// containment check, so this cannot widen what is servable — a false positive here is still
// refused there. The containment test is repeated anyway, because "does this exist?" about a
// path outside the root is a question this must not answer at all.
async function fileExists(root, uri) {
    const full = path.resolve(root, uri);
    if (full !== root && !full.startsWith(root + path.sep)) return false;
    try {
        return (await fs.stat(full)).isFile();
    } catch {
        return false;
    }
}

// A navigation asks for HTML; a subresource fetch does not. This is what keeps a deleted
// hashed asset (a stale client requesting /assets/app-<oldhash>.js after a rebuild) answering
// with a clean 404 rather than an HTML body the browser then reports as "Unexpected token '<'".
function acceptsHtml(accept) {
    return String(accept || "").includes("text/html");
}

// THE WHOLE FILE-VS-SPA DECISION, in one place so the selftest drives this and not a second
// copy of the same reasoning.
//
// A DOT DOES NOT MEAN "FILE". This used to be `uri.indexOf(".") > 0` alone, sending every
// dotted path to sendFile — so an SPA route carrying a domain name
// (/workspace/flexpont.com-project, /workspace/d250.hu-project) resolved to a file that was
// never there and 404'd. Only on refresh or a pasted link: client-side navigation never asks
// the server, so the app looked correct until someone reloaded.
//
// No shape test fixes that. `.hu` and `.js` are the same shape, so "d250.hu" cannot be told
// from "app.js" by inspection, and an extension allowlist just becomes a second place to
// update whenever a new asset type — or a new TLD — turns up. Ask the filesystem what is
// actually there, and fall through to the SPA when the answer is nothing.
//
// Returns "file" | "notfound" | "index". The deliberate consequence of "notfound": a dotted
// deep link fetched with no Accept header — curl with no flags — gets the 404 rather than the
// SPA, because nothing distinguishes it from a subresource fetch.
export async function resolveTarget({ root, uri, accept, useDefaultIndex }) {
    uri = relativeUri(uri);
    // Direct requests for the entry document need the same instance settings as an SPA navigation.
    if (useDefaultIndex || path.normalize(uri) === "index.html") return "index";
    if (uri.indexOf(".") <= 0) return "index";
    if (await fileExists(root, uri)) return "file";
    if (!acceptsHtml(accept)) return "notfound";
    return "index";
}

// A thread may build fewer languages than the instance offers (`build.languages` in threads.mjs,
// e.g. a Hungarian-only site on an English-default instance). Falling back to ß.DEFAULT_LANG
// there would ask the cache for a language that was never built and serve the no-index page
// with HTTP 200, so the fallback is the instance default only when this build has it.
export function buildFallbackLang(languages, defaultLang) {
    return languages.includes(defaultLang) || languages.length === 0 ? defaultLang : languages[0];
}

// One line of text at the end of the page.
export function withNotice(html, notice) {
    const text = notice.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const line = '<div role="status" style="position:fixed;left:0;bottom:0;z-index:99999;padding:4px 8px;font:12px sans-serif;background:#333;color:#fff">' + text + "</div>";
    const at = html.lastIndexOf("</body>");
    return at === -1 ? html + line : html.slice(0, at) + line + html.slice(at);
}

// @hook-optional(indexNotice) a module may answer { notice } for this visitor's page, asked with { request, lang }
// (@vue-modules/vite-hmr).
async function noticeFor(asked) {
    const notice = (await ß.hooks.indexNotice?.(asked))?.notice;
    return typeof notice === "string" && notice !== "" ? notice : null;
}

export default async function ({ fastify }) {
    const build = ß.thread().roles?.servers?.build || "landingpage";
    const indexdir = path.join(ß.RUNTIME.index, build);
    const LANGUAGES = Object.keys(ß.thread().build?.languages || ß.LANGUAGES);
    const FALLBACK_LANG = buildFallbackLang(LANGUAGES, ß.DEFAULT_LANG);

    function getRoot(lang = FALLBACK_LANG) {
        return indexdir + "/" + lang;
    }

    function validateLang(lang = FALLBACK_LANG) {
        if (LANGUAGES.includes(lang)) return lang;
        return FALLBACK_LANG;
    }

    function getLang(request) {
        if (request?.session?.lang) return validateLang(request.session.lang);
        const langs = (request.headers["accept-language"] || "").split(",").map((lang) => lang.trim().split(";")[0].toLowerCase());
        for (const lang of langs) if (LANGUAGES.includes(lang)) return lang;
        return FALLBACK_LANG;
    }

    // Files and the SPA shell read no collection: no relation entry snapshot (fastify include/request-context.mjs).
    fastify.get("*", { config: { relationPrepare: false } }, async (request, reply) => {
        const lang = getLang(request);
        const root = getRoot(lang);
        const uri = relativeUri(request.params["*"]);

        // static files for single page web applications
        const target = await resolveTarget({
            root,
            uri,
            accept: request.headers.accept,
            useDefaultIndex: request.useDefaultIndex,
        });

        if (target === "file") return reply.sendFile(uri, { root });
        if (target === "notfound") return reply.callNotFound();

        const html = this.store.index.html(lang);

        const notice = await noticeFor({ request, lang });
        reply.header("x-boilerplate-spa", "1").header("cache-control", "no-store").type("text/html");
        return reply.send(notice === null ? html : withNotice(html, notice));
    });
}
