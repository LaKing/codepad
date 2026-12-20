// @DOC Returns a translator function for the language of the given context (ß.getLang); it carries the code as `.lang` and keeps the verbatim fence of ß.translate
import { translateGraph } from "./include/translateGraph.mjs";

export default function getTranslator(a) {
    const lang = ß.getLang(a);
    const translator = (value) => translateGraph(lang, value);
    translator.lang = lang;
    return translator;
}
