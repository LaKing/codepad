// @DOC Vite plugin to extract language-specific strings from .vue and .mjs files at build time
// Each build targets a single language (LANG). Multilingual ¤¤ strings in source code
// are stripped down to only the target language's text. This produces separate per-language
// builds. Runtime translation of DATA values (e.g., multilingual mold fields) is handled
// separately via ß.translateString on the client.
export default function detaggerPlugin(LANG) {

    const fileRegex = /\.(vue|mjs)($|\?)/;
    const CHUNK_SEPARATOR = "¤¤";
    const ESCAPED_CHUNK_SEPARATOR = "¤¤!";
    const ESCAPED_CHUNK_SENTINEL = "\uE000DETAgGER_CHUNK\uE000";
    const LANGUAGE_PREFIX = "&";
    const ENCODED_PREFIX = "&amp;";
    function process_data(data) {
        const protectedData = data.split(ESCAPED_CHUNK_SEPARATOR).join(ESCAPED_CHUNK_SENTINEL);
        const ca = protectedData.split(CHUNK_SEPARATOR);
        let r = "";
        for (let i = 0; i < ca.length; i++) {
            if (ca[i].charAt(0) === LANGUAGE_PREFIX) {
                const prefixLen = ca[i].startsWith(ENCODED_PREFIX) ? ENCODED_PREFIX.length : LANGUAGE_PREFIX.length;
                if (ca[i].substring(prefixLen, prefixLen + LANG.length + 1) === LANG + " ")
                    r += ca[i].substring(prefixLen + LANG.length + 1, ca[i].length - 1);
            } else r += ca[i];
        }
        return r.split(ESCAPED_CHUNK_SENTINEL).join(CHUNK_SEPARATOR);
    }

    return {
        name: "detagger",
        transform(src, id) {
            if (fileRegex.test(id))
                if (!id.split("/").includes("node_modules")) {
                    if (!src.includes(CHUNK_SEPARATOR + LANGUAGE_PREFIX) && !src.includes(CHUNK_SEPARATOR + ENCODED_PREFIX) && !src.includes(ESCAPED_CHUNK_SEPARATOR)) return null;
                    const result = process_data(src, id);
                    return {
                        code: result,
                        map: null,
                    };
                }
        },
    };
}
