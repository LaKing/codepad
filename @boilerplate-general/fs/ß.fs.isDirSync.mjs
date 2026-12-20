// @DOC `ß.fs.isDirSync` The only argument is the path. Works with symlinked paths.

export default function isDirSync(path) {
    if (!ß.fs.existsSync(path)) return false;
    return ß.fs.lstatSync(ß.fs.realpathSync(path)).isDirectory();
}
