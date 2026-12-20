// @DOC Rebuilds nested JSON from the key-value pairs ß.flattenJson produced: its inverse, with the same markers and options
//
// Mechanism: a key is a locator joined by levelMarker — the top-level key, then per level either
// objectMarker followed by the entry key, or indexMarker with a 1-based index. Values that are the
// marker words (TRUE, FALSE, NULL, UNDEFINED by default) become the values they stand for; passing
// `false` for a *Value option leaves that word as text, for a reader that decides the words by a
// declared type instead. A sparse array (a hand-written file skipped an index) is compacted: the
// elements keep their order, the holes go. Values that are not strings pass through untouched.
//
// Pitfall: the flat form is lossy. A stored string "TRUE" and a boolean true flatten to the same cell,
// and a key containing a marker reads as a level; both are inherent to flattening, not fixable here.
// A key that is both a scalar and a container ("a" and "a→@→b"), or an object and an array at the
// same path, or a key no locator could have produced, throws an Error carrying the key as `error.key`.

const WORDS = { trueValue: ["TRUE", true], falseValue: ["FALSE", false], nullValue: ["NULL", null], undefinedValue: ["UNDEFINED", undefined] };

const isPlainObject = (value) => Object.prototype.toString.call(value) === "[object Object]";

function fail(message, key) {
    const error = new Error("unflattenJson: " + message + ": " + key);
    error.key = key;
    return error;
}

export default function unflattenJson(flat = {}, options = {}) {
    const levelMarker = options.levelMarker || "→";
    const objectMarker = options.objectMarker || "@";
    const indexMarker = options.indexMarker || "#";

    const words = new Map();
    for (const [option, [text, value]] of Object.entries(WORDS)) {
        const chosen = options[option] === undefined ? text : options[option];
        if (typeof chosen === "string") words.set(chosen, value);
    }
    const revive = (value) => (typeof value === "string" && words.has(value) ? words.get(value) : value);

    // "a→@→b→#2" → [{ key: "a" }, { key: "b" }, { index: 1 }]
    function parsePath(key) {
        const segments = key.split(levelMarker);
        const path = [{ key: segments[0] }];
        for (let i = 1; i < segments.length; ) {
            const segment = segments[i];
            if (segment === objectMarker && i + 1 < segments.length) {
                path.push({ key: segments[i + 1] });
                i += 2;
                continue;
            }
            if (segment.startsWith(indexMarker)) {
                const index = Number(segment.slice(indexMarker.length));
                if (!Number.isInteger(index) || index < 1) throw fail("malformed index", key);
                path.push({ index: index - 1 });
                i += 1;
                continue;
            }
            throw fail("malformed key", key);
        }
        return path;
    }

    function assign(root, key, value) {
        const path = parsePath(key);
        let node = root;
        for (let i = 0; i < path.length - 1; i++) {
            const step = path[i];
            const next = path[i + 1];
            const name = step.key !== undefined ? step.key : step.index;
            let child = node[name];
            if (child === undefined) {
                child = next.key !== undefined ? {} : [];
                node[name] = child;
            } else if (next.key !== undefined ? !isPlainObject(child) : !Array.isArray(child)) throw fail("conflicting paths", key);
            node = child;
        }
        const last = path[path.length - 1];
        const name = last.key !== undefined ? last.key : last.index;
        if (node[name] !== undefined) throw fail("conflicting paths", key);
        node[name] = value;
    }

    function compact(value) {
        if (Array.isArray(value)) return value.filter(() => true).map(compact);
        if (isPlainObject(value)) for (const key of Object.keys(value)) value[key] = compact(value[key]);
        return value;
    }

    const result = {};
    if (!isPlainObject(flat)) return result;
    for (const [key, value] of Object.entries(flat)) if (key !== "") assign(result, key, revive(value));
    return compact(result);
}
