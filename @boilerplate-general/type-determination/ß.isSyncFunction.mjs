// @DOC Returns true if value is a sync Function
export default function is(i) {
    return Object.prototype.toString.call(i) === "[object Function]";
}
