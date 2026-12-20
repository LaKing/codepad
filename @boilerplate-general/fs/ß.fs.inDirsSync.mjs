// @DOC First argument is the path we start from, second is the function to be called on each directory. The processor function works with a single argument, the directory from itself.
// NO CONSUMER beyond ß.fs.traverseFilesSync, which has none itself: nothing else in the framework or the applications calls ß.fs.inDirsSync. It stays published on purpose; drop this line with the first caller.

import * as path from "path";

export default function inDirsSync(from, process) {
    if (ß.fs.isDirSync(from)) {
        ß.fs.readdirSync(from).forEach((dir) => {
            if (ß.fs.isDirSync(path.join(from, dir))) process(dir);
        });
    }
}
