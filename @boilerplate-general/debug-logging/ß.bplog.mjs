// @DOC Appends formatted log output to a file

import * as path from "path";
import * as util from "util";
import { writeDump } from "./include/write-dump.mjs";

// ß.bplog.MODULE_URL: a selftest's child process, which has no ß, imports this file from it.
export const MODULE_URL = import.meta.url;

export default async function bplog(file, ...arg) {
    // Confidential scope (ß.confidential): a dump FILE is a logging sink like any
    // other — `util.inspect` renders the whole graph — so inside the scope every
    // argument becomes a descriptor.
    if (typeof ß.confidential === "function" && ß.confidential.active()) arg = ß.confidential.redact(arg);

    // Selftest attribution (ß.selftestRoute): tagged, never diverted — same
    // reasoning as ß.epilog. The file this appends to is under ß.BPLOG.
    const route = ß.selftestRoute();
    let str = ß.THREAD_LOGGING_PREFIX + (route === false ? "" : " test:" + route.key + " ") + "┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄\n";
    for (const a of arg) str += util.inspect(a) + "\n";

    return writeDump(path.join(ß.BPLOG, file + ".log"), str, true);
}
