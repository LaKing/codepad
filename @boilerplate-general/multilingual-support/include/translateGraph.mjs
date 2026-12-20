// @DOC The one walk ß.translate, ß.translateEn, ß.translator and ß.translateComplete share: a copy of a value in which every string went through a string translator, with the verbatim fence.
//
// Decision: one walk for the entry points, because the fence is a property of translation, not of one
// caller's spelling of it: a node the author fenced must stay its own bytes whichever of them a payload
// meets on its way out (a channel response, a notification, a log line, an export cell).
//
// The fence (module.md, "The verbatim fence"): an object carrying `verbatim: true` is returned BY REFERENCE and
// not descended into. Everything else is copied: arrays element by element, plain objects by their own
// enumerable keys. A key is defined, not assigned, so a "__proto__" data key stays a key of the copy.
export function translateGraph(lang, value, translateText = ß.translateString) {
    const type = Object.prototype.toString.call(value);
    if (type === "[object String]") return translateText(lang, value);
    if (type === "[object Array]") return value.map((element) => translateGraph(lang, element, translateText));
    if (type === "[object Object]") {
        if (value.verbatim === true) return value;
        const copy = {};
        for (const key of Object.keys(value))
            Object.defineProperty(copy, key, { value: translateGraph(lang, value[key], translateText), enumerable: true, writable: true, configurable: true });
        return copy;
    }
    return value;
}
