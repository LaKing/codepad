// @DOC Creates symlink to file with parent dir creation
// NO CONSUMER: nothing in the framework or the applications calls ß.fs.symlinkFileSync. It stays published on purpose; drop this line with the first caller.
// The same behaviour as ß.fs.symlinkPathSync.
import * as path from "path";

export default function symlinkFileSync(source, target) {
    if (ß.fs.existsSync(target)) return false;
    
    if (!ß.fs.existsSync(source)) {
        return false;
    }
    
    const target_dir = path.dirname(target);
    if (!ß.fs.existsSync(target_dir)) ß.fs.mkdirSync(target_dir, { recursive: true }); // mkdirpSync is fs-extra-only

    ß.fs.symlinkSync(source, target);
    return true;
}