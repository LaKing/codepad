// @DOC Recursively traverses files and calls callback
// NO CONSUMER: nothing in the framework or the applications calls ß.fs.traverseFilesSync. It stays published on purpose; drop this line with the first caller.
import * as path from "path";

export default function traverseFilesSync(from_path, callback) {
    function traverse(local_path) {
        ß.fs.inDirsSync(path.join(from_path, local_path), function (local_dir) {
            traverse(path.join(local_path, local_dir));
        });
        ß.fs.inFilesSync(path.join(from_path, local_path), function (local_file) {
            callback(path.join(local_path, local_file), local_file);
        });
    }

    traverse("");
}
