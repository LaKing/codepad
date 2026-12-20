// @DOC `ß.fs.isFileSync` Check if file exists for real. The only argument is the path. Works with symlinked paths.
// NO CONSUMER beyond ß.fs.inFilesSync, which has none itself: nothing else in the framework or the applications calls ß.fs.isFileSync. It stays published on purpose; drop this line with the first caller.

export default function isFileSync(path) {
    if (!ß.fs.existsSync(path)) return false;
    return ß.fs.lstatSync(ß.fs.realpathSync(path)).isFile();
}
