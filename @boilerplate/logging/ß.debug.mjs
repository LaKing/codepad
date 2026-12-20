// @DOC `ß.debug()` is a logging function that works only in debug mode
import { makeLogger } from "./include/makeLogger.mjs";

const extenders = [];
export function registerExtender(fn = () => {}) {
    extenders.push(fn);
}

// Load-time gate preserved: a no-op unless ß.DEBUG. registerExtender stays exported
// either way so a consumer can register without branching on the mode.
export default ß.DEBUG ? makeLogger({ color: "\x1b[90m", fd: 1, extenders }) : () => {};
