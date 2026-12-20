// @DOC `ß.fs.isFile` Check if file exists for real. The only argument is the path. Works with symlinked paths.
import fs from "node:fs";

export default async function isFile(filePath) {
    try {
        const realPath = fs.realpathSync(filePath);
        return fs.lstatSync(realPath).isFile();
    } catch {
        return false;
    }
}
