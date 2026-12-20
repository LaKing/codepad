// @DOC First argument is the path, second is the function to be called on each filesystem entry. The processor function works with that single argument
// NO CONSUMER beyond ß.fs.uplinkSync, which has none itself: nothing else in the framework or the applications calls ß.fs.inPathsSync. It stays published on purpose; drop this line with the first caller.
export default function inPathsSync(path, process) {
    if (!ß.fs.existsSync(path)) return;
    ß.fs.readdirSync(path).forEach((e) => process(e));
}
