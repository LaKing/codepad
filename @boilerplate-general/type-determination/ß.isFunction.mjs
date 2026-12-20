// @DOC Returns true if value is a Function or AsyncFunction
export default function isFunction(i) {
    return Object.prototype.toString.call(i) === "[object Function]" || Object.prototype.toString.call(i) === "[object AsyncFunction]";
}
