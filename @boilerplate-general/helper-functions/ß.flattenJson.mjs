// @DOC Flattens nested JSON to key-value pairs
export default function flattenJson(obj = {}, options = {}) {
    const result = {};

    const levelMarker = options.levelMarker || "→";
    const objectMarker = options.objectMarker || "@";
    const indexMarker = options.indexMarker || "#";
    const trueValue = options.trueValue || "TRUE";
    const falseValue = options.falseValue || "FALSE";
    const nullValue = options.nullValue || "NULL";
    const undefinedValue = options.undefinedValue || "UNDEFINED";

    function recurse(value, locator = []) {
        const type = Object.prototype.toString.call(value);

        const register = (i) => (result[locator.join(levelMarker)] = String(i));

        function process(i) {
            if (type === "[object String]") return register(i);
            if (type === "[object Number]") return register(i);

            if (type === "[object Boolean]") return i === true ? register(trueValue) : register(falseValue);

            if (type === "[object Null]") return register(nullValue);
            if (type === "[object Undefined]") return register(undefinedValue);

            if (type === "[object Object]") {
                for (const key of Object.keys(value)) if (Object.prototype.hasOwnProperty.call(value, key)) recurse(value[key], [...locator, objectMarker, key]);
                return;
            }

            if (type === "[object Array]") {
                for (const [index, element] of value.entries()) recurse(element, [...locator, indexMarker + (1 + index)]);
                return;
            }

            if (type === "[object Date]") return register(i.toISOString());
            // Issue #022 item 9: register() the placeholder (a bare return dropped the
            // entry from the flattened result), and fix the "[object Promise]" case
            // (the lowercase typo never matched → Promises fell to the generic branch).
            if (type === "[object AsyncFunction]") return register("#[AsyncFunction " + i.name + "]");
            if (type === "[object Function]") return register("#[Function " + i.name + "]");
            if (type === "[object Promise]") return register("#[Promise]");
            if (type === "[object RegExp]") return register("#[RegularExpression]");
            if (type === "[object Map]") return register("#[Map]");
            if (type === "[object Set]") return register("#[Set]");
            return register("#" + type);
        }

        process(value);
    }

    if (Object.prototype.toString.call(obj) === "[object Object]") for (const key of Object.keys(obj)) if (Object.prototype.hasOwnProperty.call(obj, key)) recurse(obj[key], [key]);

    return result;
}
