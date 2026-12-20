// @DOC `ß.msg()` is a fancy green logging function for lower level messages
import { makeLogger } from "./include/makeLogger.mjs";

const extenders = [];
export function registerExtender(fn = () => {}) {
    extenders.push(fn);
}

export default makeLogger({ color: "\x1b[32m", fd: 1, extenders });
