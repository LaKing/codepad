// @DOC Creates symlinks for all items in source directory
// NO CONSUMER: nothing in the framework or the applications calls ß.fs.uplinkSync. It stays published on purpose; drop this line with the first caller.
import * as path from "path";

export default function uplinkSync(from, destination) {
    if (!ß.fs.isDirSync(from)) return false;
    // Issue #017: mkdirpSync / ensureSymlinkSync are fs-extra-only; ß.fs is node:fs now.
    ß.fs.mkdirSync(destination, { recursive: true });
    ß.fs.inPathsSync(from, (r) => {
        const source = path.join(from, r);
        const target = path.join(destination, r);
        if (ß.fs.existsSync(target)) return;
        ß.fs.mkdirSync(path.dirname(target), { recursive: true });
        ß.fs.symlinkSync(source, target);
    });
    return true;
}
