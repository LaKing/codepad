// @DOC Deep merges two objects or arrays

function isNull(i) {
    return Object.prototype.toString.call(i) === "[object Null]";
}

function is(i) {
    return Object.prototype.toString.call(i) !== "[object Undefined]";
}

function isObject(i) {
    return Object.prototype.toString.call(i) === "[object Object]";
}

function isArray(i) {
    return Object.prototype.toString.call(i) === "[object Array]";
}

function mergeObjects(a, b) {
    const result = {};
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of keys) result[key] = merge(a[key], b[key]);
    return result;
}

function mergeArrays(a, b) {
    const r = [...a];
    for (const [i, _b] of b.entries())
        if (is(_b))
            if (is(r[i])) r[i] = merge(r[i], _b);
            else r[i] = _b;

    return r;
}

export default function merge(a, b) {
    if (isNull(a)) return null;
    if (isNull(b)) return null;

    if (isObject(a) && isObject(b)) return mergeObjects(a, b);
    if (isArray(a) && isArray(b)) return mergeArrays(a, b);

    if (is(b)) return b;
    if (is(a)) return a;
    return undefined;
}
