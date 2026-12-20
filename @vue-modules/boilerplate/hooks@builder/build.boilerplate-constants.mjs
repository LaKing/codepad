// @DOC Supplies the language settings shared by instances of a Vue build.
export default function ({ lang } = {}) {
    return {
        LANG: lang || ß.DEFAULT_LANG,
        DEFAULT_LANG: ß.DEFAULT_LANG,
        LANGUAGES: ß.LANGUAGES,
        DATA_LANGUAGES: ß.DATA_LANGUAGES,
    };
}
