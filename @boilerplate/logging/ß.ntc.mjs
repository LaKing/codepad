// @DOC `ß.ntc()` is a fancy yellow logging function for lower level notifications
import { makeLogger } from "./include/makeLogger.mjs";

const extenders = [];
export function registerExtender(fn = () => {}) {
    extenders.push(fn);
}

export default makeLogger({ color: "\x1b[33m", fd: 1, extenders });
