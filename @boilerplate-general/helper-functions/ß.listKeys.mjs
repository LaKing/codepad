// @DOC Lists all nested keys with dot notation paths
// NO CONSUMER: nothing in the framework or the applications calls ß.listKeys. It stays published on purpose; drop this line with the first caller.
export default function listKeys(prefix = '', object = {}) {
    const keys = [];

    const enlist = (path, obj = {}) => {
        Object.keys(obj).forEach((key) => {
            keys.push(path + "." + key);
            if (Object.prototype.toString.call(obj[key]) === "[object Object]") enlist(path + "." + key, obj[key]);
        });
    };

    enlist(prefix, object);

    return keys;
}
