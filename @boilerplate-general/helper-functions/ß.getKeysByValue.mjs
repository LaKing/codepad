// @DOC Returns all keys matching given value
// NO CONSUMER: nothing in the framework or the applications calls ß.getKeysByValue. It stays published on purpose; drop this line with the first caller.
export default function getKeysByValue(object, value) {
    return Object.entries(object)
        .filter(([key, val]) => val === value)
        .map(([key]) => key);
}
