// @DOC Translates data to English language: every string of the graph, with the verbatim fence of ß.translate
import { translateGraph } from "./include/translateGraph.mjs";

// ß.translateEn.MODULE_URL: a selftest's child process, which has no ß, imports this file from it.
export const MODULE_URL = import.meta.url;

export default function translate(data) {
    return translateGraph("en", data);
}
