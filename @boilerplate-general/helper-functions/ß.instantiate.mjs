// @DOC Recursively evaluates functions and awaits promises
// NO CONSUMER: nothing in the framework or the applications calls ß.instantiate. It stays published on purpose; drop this line with the first caller.
export default async function instantiate(i, ...args) {
    if (Object.prototype.toString.call(i) === "[object AsyncFunction]") return instantiate(await i(...args), ...args);
    if (Object.prototype.toString.call(i) === "[object Function]") return instantiate(i(...args), ...args);
    if (Object.prototype.toString.call(i) === "[object Promise]") return instantiate(await i, ...args);

    if (Object.prototype.toString.call(i) === "[object String]") return i;
    if (Object.prototype.toString.call(i) === "[object Number]") return i;
    if (Object.prototype.toString.call(i) === "[object Boolean]") return i;
    if (Object.prototype.toString.call(i) === "[object Null]") return null;
    if (Object.prototype.toString.call(i) === "[object Undefined]") return undefined;

    if (Object.prototype.toString.call(i) === "[object Array]") {
        return await Promise.all(i.map(async (e) => await instantiate(e, ...args)));
    }
    if (Object.prototype.toString.call(i) === "[object Object]") {
        const copy = {};
        for (const attr in i) {
            if (!Object.prototype.hasOwnProperty.call(i, attr)) {
                continue;
            }
            copy[attr] = await instantiate(i[attr], ...args);
        }

        return copy;
    }

    if (Object.prototype.toString.call(i) === "[object Date]") return new Date(i.getTime());
    if (Object.prototype.toString.call(i) === "[object RegExp]") return i;

    // what the type is this then?
    // map, set, class,
    return i;
}
