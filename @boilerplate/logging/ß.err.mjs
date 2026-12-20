// @DOC `ß.err()` is a fancy red logging function, mainly for system errors
import { makeLogger } from "./include/makeLogger.mjs";

const extenders = [];
export function registerExtender(fn = () => {}) {
    extenders.push(fn);
}

// stderr (fd 2), returns a messaged Error so `throw ß.err(...)` composes. A shutdown interruption is a
// notice instead (include/shutdownInterruption.mjs).
export default makeLogger({ color: "\x1b[31m", fd: 2, returnsError: true, extenders, name: "err" });
