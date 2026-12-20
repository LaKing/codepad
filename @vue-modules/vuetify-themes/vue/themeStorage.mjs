// @DOC Cross-subdomain theme persistence.
//
// localStorage is per-origin, so admin.example.com and fox.example.com get
// independent stores — switching the theme on one app doesn't propagate
// to the other. To make theming feel global the chosen theme is also
// written to a cookie scoped to the parent domain (e.g.
// `.v4-devel.d250.hu`), which every subdomain on that parent reads on the
// next page load.
//
// Cookie wins over localStorage on read so a switch made on any app is
// authoritative everywhere; localStorage stays as a per-app fallback for
// hosts that have no parent (single-label or `localhost`).
//
// localStorage itself needs no tag: it is origin-scoped, and the origin
// includes the port that already distinguishes instances.
import ß from "@/boilerplate/boilerplate.mjs";

// Instance-tagged: the theme cookie is deliberately scoped to the PARENT domain
// so every subdomain of one instance shares it — which also means two instances
// on one hostname would share it. The tag (baked in at build time) keeps a stage
// instance from following production's theme. Empty at the default public port.
const COOKIE_NAME = "theme" + (ß.INSTANCE_TAG || "");
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365; // 1 year

function parentDomain() {
    const host = (typeof window !== "undefined" && window.location?.hostname) || "";
    if (!host) return null;
    const parts = host.split(".");
    // localhost or single-label hosts: no parent — caller will fall back to
    // a host-only cookie (no domain attribute). We return null here so the
    // setter knows to skip the domain= attribute.
    if (parts.length < 3) return null;
    return "." + parts.slice(1).join(".");
}

function readCookie(name) {
    if (typeof document === "undefined") return null;
    const prefix = name + "=";
    for (const part of document.cookie.split(";")) {
        const trimmed = part.trim();
        if (trimmed.startsWith(prefix)) return decodeURIComponent(trimmed.slice(prefix.length));
    }
    return null;
}

function writeCookie(name, value) {
    if (typeof document === "undefined") return;
    const enc = encodeURIComponent(value);
    const domain = parentDomain();
    const attrs = [
        `${name}=${enc}`,
        "Path=/",
        `Max-Age=${COOKIE_MAX_AGE}`,
        "SameSite=Lax",
    ];
    if (domain) attrs.push(`Domain=${domain}`);
    if (typeof window !== "undefined" && window.location?.protocol === "https:") {
        attrs.push("Secure");
    }
    document.cookie = attrs.join("; ");
}

export function getStoredTheme() {
    // Cookie first — wins so a switch from any subdomain is authoritative.
    const fromCookie = readCookie(COOKIE_NAME);
    if (fromCookie) return fromCookie;
    if (typeof localStorage === "undefined") return null;
    return localStorage.getItem(COOKIE_NAME);
}

export function setStoredTheme(name) {
    if (!name) return;
    if (typeof localStorage !== "undefined") {
        localStorage.setItem(COOKIE_NAME, name);
    }
    writeCookie(COOKIE_NAME, name);
}
