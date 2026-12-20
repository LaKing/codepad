// @DOC Returns true if value is a Promise
// NO CONSUMER: nothing in the framework or the applications calls ß.isPromise. It stays published on purpose; drop this line with the first caller.
export default function isPromise(i) {
    return Object.prototype.toString.call(i) === "[object Promise]";
}
