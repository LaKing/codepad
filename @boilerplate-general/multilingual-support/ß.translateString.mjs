// @DOC Parses inline ¤¤&lang markers for translation
const CHUNK_SEPARATOR = "¤¤";
const LANGUAGE_PREFIX = "&";

// A sort of search and replace

/*
 *  lang: string like 'en' or 'hu'
 *  data: string
 *
 *  returns the translated data as string
 */

// this is a core function, without validation

// ß.translateString.MODULE_URL: a selftest's child process, which has no ß, imports this file from it.
export const MODULE_URL = import.meta.url;

export default function translateString(lang, data) {
    // create chunks array
    var ca = data.split(CHUNK_SEPARATOR);
    // resulting string will be here
    var r = "";
    // iterate through the chunks
    for (var i = 0; i < ca.length; i++) {
        // Only chunks after a CHUNK_SEPARATOR (i > 0) can be language-specific markers;
        // plain text starting with "&" (e.g. HTML entities like "&#246;sszeg") is chunk 0.
        if (i > 0 && ca[i].charAt(0) === LANGUAGE_PREFIX) {
            // check if need to keep it, other
            if (ca[i].substring(0, LANGUAGE_PREFIX.length + lang.length + 1) === LANGUAGE_PREFIX + lang + " ")
                r += ca[i].substring(LANGUAGE_PREFIX.length + lang.length + 1, ca[i].length - 1);
        } else {
            // if it is not a language specific chunk, we have to keep it
            r += ca[i];
        }
    }
    return r;
}
