// @DOC Deep clone with a "#[object Type]" string fallback for non-clonable types; SILENTLY returns undefined when the walk throws — the caller owns the diagnosis
// NO CONSUMER: nothing in the framework or the applications calls ß.structuredClone. It stays published on purpose; drop this line with the first caller.
// Pitfall: the "[object promise]" test below never matches (the tag is "[object Promise]"), so a Promise is not answered as "#[Promise]".
export default function clone(i) {
    const type = Object.prototype.toString.call(i);

    try {
        if (type === "[object String]") return i;
        if (type === "[object Number]") return i;

        if (type === "[object Boolean]") return i;
        if (type === "[object Null]") return null;
        if (type === "[object Undefined]") return undefined;

        if (type === "[object Array]") {
            return i.map((e) => clone(e));
        }
        if (type === "[object Object]") {
            const copy = {};
            for (const attr in i) if (Object.prototype.hasOwnProperty.call(i, attr)) copy[attr] = clone(i[attr]);
            return copy;
        }

        if (type === "[object Date]") return new Date(i.getTime());
        if (type === "[object AsyncFunction]") return "#[AsyncFunction " + i.name + "]";
        if (type === "[object Function]") return "#[Function " + i.name + "]";
        if (type === "[object promise]") return "#[Promise]";

        if (type === "[object RegExp]") return new RegExp(i.source, i.flags);

        // https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Structured_clone_algorithm#supported_types
        if (type === "[object Map]") {
            const newMap = new Map();
            for (const [key, value] of i) newMap.set(clone(key), clone(value));
            return newMap;
        }
        if (type === "[object Set]") {
            const newSet = new Set();
            for (const item of i) newSet.add(clone(item));
            return newSet;
        }
      
		//if (type === "[object Error]")   

        // what the type is this then?
        return "#" + type;
    } catch {
        // SILENT refusal, as in `ß.clone` — a shared helper's log volume is set by
        // its callers, and both a devlog dump of the offending VALUE and a bare
        // `console.trace()` were unconditional (log-noise-debt AC3). Returning
        // `undefined` is the report; the caller owns the diagnosis.
        return undefined;
    }
}
