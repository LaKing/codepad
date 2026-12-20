// @DOC ß.translate with a fallback: a text that lacks the chosen language comes out in another language instead of empty
//
// Decision: the fallback picks ONE language for the whole string and then runs ß.translateString once, so the
// untagged text between the tagged chunks stays where it was and the result is never a mix of languages.
// Order: the chosen language, ß.DEFAULT_LANG, the other registered languages, any other language tagged in the text.
// A string without `¤¤&` is returned as it is: ß.translateString would drop a plain text that starts with `&`.
import { translateGraph } from "./include/translateGraph.mjs";

// The languages tagged in the text, in order, each with whether any of its chunks holds more than whitespace.
function taggedLanguages(data) {
    const tagged = new Map();
    for (const chunk of data.split("¤¤")) {
        const tag = /^&([^\s&]+) /.exec(chunk);
        if (tag) tagged.set(tag[1], tagged.get(tag[1]) === true || chunk.slice(tag[0].length, -1).trim() !== "");
    }
    return tagged;
}

function completeString(lang, data) {
    if (!data.includes("¤¤&")) return data;
    const tagged = taggedLanguages(data);
    const order = [lang, ß.DEFAULT_LANG, ...Object.keys(ß.LANGUAGES), ...tagged.keys()];
    return ß.translateString(order.find((code) => tagged.get(code) === true) ?? lang, data);
}

export default function translateComplete(lang, data) {
    if (typeof data === "string") return completeString(lang, data);
    if (typeof data === "object" && data) return translateGraph(lang, data, completeString);
    return data;
}
