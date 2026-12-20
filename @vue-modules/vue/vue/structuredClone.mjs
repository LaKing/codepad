// @DOC Deep clone with a "#[object Type]" string fallback for non-clonable types; SILENTLY returns undefined when the walk throws — the caller owns the diagnosis
export default function structuredClone(i) {
  try {
    if (Object.prototype.toString.call(i) === "[object String]") return i;
    if (Object.prototype.toString.call(i) === "[object Number]") return i;

    if (Object.prototype.toString.call(i) === "[object Boolean]") return i;
    if (Object.prototype.toString.call(i) === "[object Null]") return null;
    if (Object.prototype.toString.call(i) === "[object Undefined]") return undefined;

    if (Object.prototype.toString.call(i) === "[object Array]") {
        return i.map((e) => structuredClone(e));
    }
    if (Object.prototype.toString.call(i) === "[object Object]") {
        const copy = {};
        for (const attr in i) if (Object.prototype.hasOwnProperty.call(i, attr)) copy[attr] = structuredClone(i[attr]);
        return copy;
    }

    if (Object.prototype.toString.call(i) === "[object Date]") return new Date(i.getTime());
    if (Object.prototype.toString.call(i) === "[object AsyncFunction]") return "#[AsyncFunction " + i.name + "]";
    if (Object.prototype.toString.call(i) === "[object Function]") return "#[Function " + i.name + "]";
    if (Object.prototype.toString.call(i) === "[object RegExp]") return new RegExp(i.source, i.flags);

    // https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Structured_clone_algorithm#supported_types
    if (Object.prototype.toString.call(i) === "[object Map]") {
        const newMap = new Map();
        for (const [key, value] of i) newMap.set(structuredClone(key), structuredClone(value));
        return newMap;
    }
    if (Object.prototype.toString.call(i) === "[object Set]") {
        const newSet = new Set();
        for (const item of i) newSet.add(structuredClone(item));
        return newSet;
    }

    // what the type is this then?
    return "#" + Object.prototype.toString.call(i);
  } catch {
    // SILENT refusal — the browser-side twin of `ß.structuredClone`. A shared helper
    // does not own its own log volume; the caller owns the diagnosis, and here the
    // dump went to the user's console (log-noise-debt AC3).
    return undefined;
  }
}