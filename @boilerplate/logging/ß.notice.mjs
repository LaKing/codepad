// @DOC `ß.notice()` is a fancy yellow logging function for higher level notification
import { makeLogger } from "./include/makeLogger.mjs";

const extenders = [];
export function registerExtender(fn = () => {}) {
    extenders.push(fn);
}

export default makeLogger({ color: "\x1b[33m", fd: 1, translate: true, extenders });
