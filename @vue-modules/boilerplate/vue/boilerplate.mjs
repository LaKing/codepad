// @DOC Combines the build language with the public settings of the instance that served this page.
// The UI is translated at BUILD time by the detagger plugin — each build targets
// one language (ß.LANG). Runtime translation is only needed for DATA values
// (e.g., multilingual mold fields) that contain ¤¤ markers at runtime.
/* global ß_BOILERPLATE */
const ß = typeof ß_BOILERPLATE !== "undefined" ? ß_BOILERPLATE : {};
const runtime = globalThis.document?.getElementById("bp-runtime");
if (runtime) Object.assign(ß, JSON.parse(runtime.textContent));

// Current session language (equals the build language — UI language switches require a page reload)
ß.lang = ß.LANG || ß.DEFAULT_LANG || "en";

// Client-side multilingual string parser — same algorithm as ß.translateString on the server.
// Used for runtime data translation (e.g., VuetiformComponent's multilingual field editing).
// A local function, so ß.translate below calls this client copy, never the server factory's name.
function translateString(lang, data) {
    if (data === undefined || data === null) return "";
    if (typeof data !== "string") return data;
    if (!data.includes("¤¤")) return data;
    const ca = data.split("¤¤");
    let r = "";
    for (let i = 0; i < ca.length; i++) {
        if (ca[i].charAt(0) === "&") {
            if (ca[i].substring(0, 1 + lang.length + 1) === "&" + lang + " ") r += ca[i].substring(1 + lang.length + 1, ca[i].length - 1);
        } else {
            r += ca[i];
        }
    }
    return r;
}
ß.translateString = translateString;

// Convenience: translate to current lang
ß.translate = function (data) {
    return translateString(ß.lang, data);
};

export default ß;
