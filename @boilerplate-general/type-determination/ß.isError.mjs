// @DOC Returns true if value is an Error
// NO CONSUMER: nothing in the framework or the applications calls ß.isError. It stays published on purpose; drop this line with the first caller.
export default function isError(i) {
    return Object.prototype.toString.call(i) === "[object Error]";
}
