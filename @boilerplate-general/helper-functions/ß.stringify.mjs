// @DOC Async stringify with function evaluation
export default async function stringify(i, ...args) {
    if (Object.prototype.toString.call(i) === "[object String]") return i;
    if (Object.prototype.toString.call(i) === "[object Null]") return "Null";
    if (Object.prototype.toString.call(i) === "[object Number]") return i.toString();

    if (Object.prototype.toString.call(i) === "[object Array]") {
        let results = [];
        for (const e of i) results.push(await stringify.call(this, e, ...args));
        if (results.length > 0) return "['" + results.join("','") + "']";
        return "[]";
    }

    if (Object.prototype.toString.call(i) === "[object Object]") {
        let str = "";
        for (const attr in i) if (Object.prototype.hasOwnProperty.call(i, attr)) str += "'" + attr + "':'" + (await stringify.call(this, i[attr], ...args)) + "',";
        return "{" + str + " }";
    }

    if (Object.prototype.toString.call(i) === "[object AsyncFunction]")
        try {
            return await i(...args);
        } catch (e) {
            this.err("ß.stringify Failed at " + i);
            đ(e);
            return "ERROR";
        }

    if (Object.prototype.toString.call(i) === "[object Function]")
        try {
            return i(...args);
        } catch (e) {
            this.err("ß.stringify Failed at " + i);
            đ(e);
            return "ERROR";
        }

    if (Object.prototype.toString.call(i) === "[object Boolean]") return i.toString();
    if (Object.prototype.toString.call(i) === "[object Date]") return new Date(i).toISOString();

    if (Object.prototype.toString.call(i) === "[object RegExp]") return i.source + "-" + i.flags;
    if (Object.prototype.toString.call(i) === "[object Undefined]") return "undefined";

    // what the type is this then?
    return Object.prototype.toString.call(i);
}
