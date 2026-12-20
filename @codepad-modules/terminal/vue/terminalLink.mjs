// @DOC Resolves an xterm OSC-8 link URI into { url, confirm } for Codepad, or null if rejected.
// xterm.js requires allowNonHttpProtocols: true to deliver file:// OSC-8 links; without a strict
// allowlist that would also expose javascript: or arbitrary file:// paths. Only http(s) URLs and
// local file:// paths under /srv/<name>-project are accepted. Local file:// and same-origin links
// open directly; foreign http(s) hosts set confirm: true so the full target URL is shown first.
// Plain JavaScript with no browser import, so selftest@servers/terminal-link.mjs runs this code directly.

const PROJECT_PATH = /^\/srv\/[A-Za-z0-9][A-Za-z0-9._-]*-project(?:\/.*)?$/;
const HASH_LINE = /^#L(\d+)/i;
const SUFFIX_LINE = /:(\d+)(?::\d+)?$/;

function positiveInt(raw) {
    if (!raw || !/^\d+$/.test(raw)) return null;
    const n = Number(raw);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function parseOrigin(origin) {
    if (typeof origin !== "string" || !origin) return null;
    try {
        const parsed = new URL(origin);
        return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.origin : null;
    } catch {
        return null;
    }
}

function encodePath(pathname) {
    return encodeURI(pathname).replace(/#/g, "%23").replace(/\?/g, "%3F");
}

export function resolveTerminalLink(uri, origin) {
    if (typeof uri !== "string" || !uri) return null;

    let parsed;
    try {
        parsed = new URL(uri);
    } catch {
        return null;
    }

    const ownOrigin = parseOrigin(origin);

    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return { url: parsed.href, confirm: !ownOrigin || parsed.origin !== ownOrigin };
    }
    if (parsed.protocol !== "file:") return null;
    if (!ownOrigin || (parsed.hostname !== "" && parsed.hostname !== "localhost")) return null;

    let pathname;
    try {
        pathname = decodeURIComponent(parsed.pathname);
    } catch {
        return null;
    }
    if (pathname.includes("\\") || pathname.includes("\0") || /(?:^|\/)\.\.(?:\/|$)/.test(pathname)) return null;

    let line = positiveInt(parsed.searchParams.get("line"));
    if (!line) {
        const hashMatch = HASH_LINE.exec(parsed.hash);
        if (hashMatch) line = positiveInt(hashMatch[1]);
    }
    if (!line) {
        const suffixMatch = SUFFIX_LINE.exec(pathname);
        if (suffixMatch) {
            line = positiveInt(suffixMatch[1]);
            if (line) pathname = pathname.slice(0, suffixMatch.index);
        }
    }

    if (!PROJECT_PATH.test(pathname)) return null;

    return { url: `${ownOrigin}${encodePath(pathname)}${line ? `?line=${line}` : ""}`, confirm: false };
}
