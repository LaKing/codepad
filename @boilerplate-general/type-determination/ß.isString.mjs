// @DOC Returns true if value is a String
export default function isString(i) {
    return Object.prototype.toString.call(i) === "[object String]";
}