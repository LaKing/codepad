// @DOC Writes detailed debug output to timestamped files
import * as path from "path";
import * as util from "util";
import { writeDump } from "./include/write-dump.mjs";
const options = {
    depth: 100, // Set depth to 100
    colors: false, // Optional: false for saving to files, true for terminal colors
    compact: false, // Optional: false makes output more readable
};

// ß.epilog.MODULE_URL: a selftest's child process, which has no ß, imports this file from it.
export const MODULE_URL = import.meta.url;

export default async function epilog(file, ...args) {
    // A debug DUMP FILE is a logging sink like any other — `util.inspect` at depth
    // 100 is the most value-bearing rendering in the process. Inside a
    // `ß.confidential` scope it receives descriptors (`ß.confidential.mjs`).
    if (typeof ß.confidential === "function" && ß.confidential.active()) args = ß.confidential.redact(args);
    // Selftest attribution (ß.selftestRoute): tagged, never diverted. This sink
    // writes a caller-named dump file under ß.BPLOG, not `runtime/log/current/project.log`, so it
    // is not a source of operational-log noise at all — but a dump a test produced
    // must still say so, or two runs' files are indistinguishable.
    const route = ß.selftestRoute();
    let str = route === false ? "" : "test:" + route.key + "\n";
    for (const a of args) if (a !== undefined) str += util.inspect(a, options) + "\n";
	const filepath = path.join(ß.BPLOG, file + ".log");
    return await writeDump(filepath, str) ? filepath : false;
}
