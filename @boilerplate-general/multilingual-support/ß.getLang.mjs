// @DOC Extracts language code from various sources
// ß.getLang.MODULE_URL: a selftest's child process, which has no ß, imports this file from it.
export const MODULE_URL = import.meta.url;

export default function getLang(arg) {
    let lang = ß.DEFAULT_LANG || "en";

    // do a best guess on the argument
    if (Object.prototype.toString.call(arg) === "[object String]") return arg;
    if (Object.prototype.toString.call(arg) === "[object Object]") {
        if (arg.lang) return arg.lang;
        if (arg.session?.lang) return arg.session.lang;
        if (arg.handshake?.session?.lang) return arg.handshake.session.lang;
    }

    if (Object.prototype.toString.call(arg) === "[object Function]") return arg();

    if (!ß.LANGUAGES[lang]) return ß.DEFAULT_LANG;

    return lang;
}
