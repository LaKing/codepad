// @DOC `ß.error()` is a fancy red logging function, mainly for userspace errors
import { makeLogger } from "./include/makeLogger.mjs";

const extenders = [];
export function registerExtender(fn = () => {}) {
    extenders.push(fn);
}

// stderr (fd 2), translated (user-facing), returns a messaged Error. A shutdown interruption is a
// notice instead (include/shutdownInterruption.mjs).
export default makeLogger({ color: "\x1b[31m", fd: 2, translate: true, returnsError: true, extenders, name: "error" });
