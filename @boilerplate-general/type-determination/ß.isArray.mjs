// @DOC Returns true if value is an Array
export default function isArray(i) {
   return Object.prototype.toString.call(i) === "[object Array]";
}