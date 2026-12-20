// @DOC Access nested property via dot notation string
// NO CONSUMER: nothing in the framework or the applications calls ß.access. It stays published on purpose; drop this line with the first caller.

export default function access(document, accessor) {
    let pointer = document;

    if (!accessor) return null;

    for (const a of accessor.split(".")) {
        pointer = pointer[a];
        if (pointer === undefined || pointer === null) return pointer;
    }
    return pointer;
}
