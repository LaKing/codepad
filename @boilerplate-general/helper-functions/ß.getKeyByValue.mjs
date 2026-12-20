// @DOC Returns first key matching given value
// NO CONSUMER: nothing in the framework or the applications calls ß.getKeyByValue. It stays published on purpose; drop this line with the first caller.
export default function getKeyByValue(object, value) {
    let entry = Object.entries(object).find(([key, val]) => val === value);
    return entry && entry[0];
}
