// @DOC Returns true if value is not undefined

export default function is(i) {
    return Object.prototype.toString.call(i) !== "[object Undefined]";
}
