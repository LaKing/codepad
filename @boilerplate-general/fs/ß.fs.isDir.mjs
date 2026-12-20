// @DOC `await ß.fs.isDir` The only argument is the path. Works with symlinked paths.
import fs from "node:fs";

export default async function isDir(dirPath, callback) {
    let result;
    try {
        const realPath = fs.realpathSync(dirPath);
        result = fs.lstatSync(realPath).isDirectory();
    } catch {
        result = false;
    }
    if (typeof callback === "function") callback(null, result);
    return result;
}
