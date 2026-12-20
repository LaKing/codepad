// @DOC Returns true if value is a valid Number
export default function is(i) {
    if (Object.prototype.toString.call(i) !== "[object Number]") return false;
    if (isNaN(i)) return false;
    return true;
}
