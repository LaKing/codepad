// @DOC Returns true if value is a plain Object
export default function isObject(i) {
    return Object.prototype.toString.call(i) === "[object Object]";
}
