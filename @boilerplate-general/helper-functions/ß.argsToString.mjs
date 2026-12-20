// @DOC Converts arguments to space-separated string
// NO CONSUMER: nothing in the framework or the applications calls ß.argsToString. It stays published on purpose; drop this line with the first caller.
export default function argsToString(...args) {
    return args
        .map((e) => {
            if (e === null) return "null";
            if (e === undefined) return "undefined";
            if (typeof e === "string") return e;
            if (typeof e === "object") return JSON.stringify(e).replace(/"/g, "");

            if (typeof e.toString === "function") return e.toString();
            return "unknown-type?";
        })
        .join(" ");
}
