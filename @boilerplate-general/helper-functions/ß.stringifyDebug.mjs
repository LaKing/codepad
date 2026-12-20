// @DOC Debug stringify with type annotations
// NO CONSUMER: nothing in the framework or the applications calls ß.stringifyDebug. It stays published on purpose; drop this line with the first caller.
export default function stringify(i) {
  
    if (Object.prototype.toString.call(i) === "[object Array]") {
        return " [" + i.map((e) => stringify(e)).join(" ") + "]";
    }
    if (Object.prototype.toString.call(i) === "[object AsyncFunction]") return " #[AsyncFunction: " + i.name + "]";
    if (Object.prototype.toString.call(i) === "[object Boolean]") return " " + i;
    if (Object.prototype.toString.call(i) === "[object Date]") return " " + ß.now(i);
    if (Object.prototype.toString.call(i) === "[object Function]") return " #[Function: " + i.name + "]"; // a sync Function was mislabeled AsyncFunction
    if (Object.prototype.toString.call(i) === "[object Null]") return " null";
    if (Object.prototype.toString.call(i) === "[object Number]") return " " + i;
    if (Object.prototype.toString.call(i) === "[object Object]") {
        let str = " {";
        for (const attr in i)
            if (Object.prototype.hasOwnProperty.call(i, attr)) {
                str += " " + attr + ":";
                str += stringify(i[attr]);
            }
        return str + " }";
    }
    if (Object.prototype.toString.call(i) === "[object RegExp]") return " " + i.source + "-" + i.flags;
    if (Object.prototype.toString.call(i) === "[object String]") return " " + i;
    if (Object.prototype.toString.call(i) === "[object Undefined]") return " undefined";

    // what the type is this then?
    return " #" + Object.prototype.toString.call(i);
}