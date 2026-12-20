//  @DOC First argument is the path we start from, second is the function to be called on each file. The processor function works with a single argument, the filename itself.
// NO CONSUMER beyond ß.fs.traverseFilesSync, which has none itself: nothing else in the framework or the applications calls ß.fs.inFilesSync. It stays published on purpose; drop this line with the first caller.

import * as path from "path";

export default function inFilesSync(from, process) {
    if (ß.fs.isDirSync(from))
        ß.fs.readdirSync(from).forEach((file) => {
            if (ß.fs.isFileSync(path.join(from, file))) process(file);
        });
}
