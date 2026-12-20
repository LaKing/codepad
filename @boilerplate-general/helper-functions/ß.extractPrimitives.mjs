// @DOC Extracts all primitive values from nested object
// NO CONSUMER: nothing in the framework or the applications calls ß.extractPrimitives. It stays published on purpose; drop this line with the first caller.
export default function extractPrimitives(obj = {}) {
    let result = [];

    function traverse(value) {
        if (typeof value === "string" || typeof value === "number") {
            result.push(value.toString());
        } else if (Array.isArray(value)) {
            value.forEach(traverse);
        } else if (value !== null && typeof value === "object") {
            Object.values(value).forEach(traverse);
        }
    }

    traverse(obj);
    return result;
}
