// @DOC `ß.log()` is a fancy gray-colored logging function
import { makeLogger } from "./include/makeLogger.mjs";

const extenders = [];
export function registerExtender(fn = () => {}) {
    extenders.push(fn);
}

export default makeLogger({ color: "\x1b[90m", fd: 1, extenders });
