// @DOC `ß.message()` is a fancy green logging function, intended higher level messages
import { makeLogger } from "./include/makeLogger.mjs";

const extenders = [];
export function registerExtender(fn = () => {}) {
    extenders.push(fn);
}

export default makeLogger({ color: "\x1b[32m", fd: 1, translate: true, extenders });
