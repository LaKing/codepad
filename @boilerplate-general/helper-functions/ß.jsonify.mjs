// @DOC Returns only JSON-encodable primitives and structures
export default async function jsonify(i, ...args) {
    if (Object.prototype.toString.call(i) === "[object String]") return i;
    if (Object.prototype.toString.call(i) === "[object Number]") return i;
    if (Object.prototype.toString.call(i) === "[object Boolean]") return i;
    if (Object.prototype.toString.call(i) === "[object Null]") return null;
    if (Object.prototype.toString.call(i) === "[object Undefined]") return null; // JSON does not support undefined, converting to null

    if (Object.prototype.toString.call(i) === "[object Array]") {
        return await Promise.all(i.map(async (e) => await jsonify.call(this, e, ...args))); // Recursively process array elements
    }

    if (Object.prototype.toString.call(i) === "[object Object]") {
        const copy = {};
        // Filter keys starting with "@"
        for (const attr in i) {
            if (attr[0] === "@") {
                continue;
            }
            if (!Object.prototype.hasOwnProperty.call(i, attr)) {
                continue;
            }
            copy[attr] = await jsonify.call(this, i[attr], ...args); // Recursively process object properties
        }
        return copy;
    }

    if (Object.prototype.toString.call(i) === "[object AsyncFunction]") {
        return await i.call(this, ...args); // Invoke async function with arguments
    }

    if (Object.prototype.toString.call(i) === "[object Promise]") {
        return await i;
    }
  
    if (Object.prototype.toString.call(i) === "[object Function]") {
        return i.call(this,...args); // Invoke regular function with arguments
    }

    if (Object.prototype.toString.call(i) === "[object Date]") {
        return i.toISOString(); // Serialize date as ISO string
    }

    if (Object.prototype.toString.call(i) === "[object RegExp]") {
        return i.toString(); // Serialize regex as a string
    }

    // Default fallback for unsupported or unknown types
    return null;
}
