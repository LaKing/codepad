// @DOC File operations on a borrowed descriptor, using the native Node-API helper only when a file is actually read.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const fstat = promisify(fs.fstat);
const read = promisify(fs.read);
const close = promisify(fs.close);
const load = createRequire(import.meta.url);
let binding;

function native() {
    const directory = fs.realpathSync(fileURLToPath(new URL(".", import.meta.url)));
    return (binding ??= load(path.resolve(directory, "../../runtime/platform/darwin-files.node")));
}

export const descriptors = Object.freeze({
    async openedPath(fd) {
        return native().openedPath(fd);
    },
    async names(fd) {
        return native().names(fd);
    },
    async openChild(parent, name) {
        const fd = native().openChild(parent, name);
        return {
            fd,
            stat: () => fstat(fd),
            read: (buffer, offset, length, position) => read(fd, buffer, offset, length, position),
            close: () => close(fd),
        };
    },
});
