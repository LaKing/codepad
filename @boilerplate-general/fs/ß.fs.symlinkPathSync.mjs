// @DOC Creates symlink to path with parent dir creation
// NO CONSUMER: nothing in the framework or the applications calls ß.fs.symlinkPathSync. It stays published on purpose; drop this line with the first caller.
// The same behaviour as ß.fs.symlinkFileSync.
import * as path from "path";

export default function symlinkPathSync(source, target) {
    if (ß.fs.existsSync(target)) return false;

    if (!ß.fs.existsSync(source)) return false;

    const target_dir = path.dirname(target);
    if (!ß.fs.existsSync(target_dir)) ß.fs.mkdirSync(target_dir, { recursive: true }); // mkdirpSync is fs-extra-only

    ß.fs.symlinkSync(source, target);
    return true;
}
