// @DOC Returns true if value is null
// NO CONSUMER: nothing in the framework or the applications calls ß.isNull. It stays published on purpose; drop this line with the first caller.
export default function isNull(i) {
    return Object.prototype.toString.call(i) === "[object Null]";
}
