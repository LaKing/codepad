// @DOC Returns true if value is an AsyncFunction
export default function is(i) {
   return Object.prototype.toString.call(i) === "[object AsyncFunction]";
}