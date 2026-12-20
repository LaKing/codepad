// @DOC Recursively freezes an own-property object/function graph
export default function lock(obj, seen = new Set()) {
    if (obj === null) return obj;
    if (typeof obj !== "object" && typeof obj !== "function") return obj;
    if (seen.has(obj)) return obj;
    seen.add(obj);

    for (const key of Reflect.ownKeys(obj)) {
        const descriptor = Object.getOwnPropertyDescriptor(obj, key);
        if (!descriptor) continue;
        if ("value" in descriptor) lock(descriptor.value, seen);
    }

    return Object.freeze(obj);
}
