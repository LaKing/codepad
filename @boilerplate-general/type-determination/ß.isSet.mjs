// @DOC Returns true if value is a Set
// NO CONSUMER: nothing in the framework or the applications calls ß.isSet. It stays published on purpose; drop this line with the first caller.
export default function is(i) {
    return Object.prototype.toString.call(i) === "[object Set]";
}
