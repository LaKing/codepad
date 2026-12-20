// @DOC What an observation may write about the process: fixed names for asynchronous resources, call sites in module source files and source digests
/* global ß */
import { asyncWrapProviders } from "node:async_hooks";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getCallSites } from "node:util";

// Node's own resource types. A library names its own (new AsyncResource(<any text>)), and that text can hold anything.
const KNOWN_TYPES = new Set([...Object.keys(asyncWrapProviders), "Timeout", "Immediate", "TickObject", "Microtask"]);
export const resourceType = (type) => (KNOWN_TYPES.has(type) ? type : "custom");

// The types that start an exchange with something outside this thread's memory.
const EXTERNAL = new Map(
    Object.entries({
        file: "FSREQCALLBACK FSREQPROMISE FILEHANDLE FILEHANDLECLOSEREQ FSEVENTWRAP STATWATCHER BLOBREADER",
        network:
            "TCPWRAP TCPCONNECTWRAP TCPSERVERWRAP PIPECONNECTWRAP PIPESERVERWRAP TLSWRAP UDPWRAP UDPSENDWRAP GETADDRINFOREQWRAP GETNAMEINFOREQWRAP QUERYWRAP DNSCHANNEL HTTPCLIENTREQUEST HTTPINCOMINGMESSAGE HTTP2SESSION HTTP2STREAM",
        process: "PROCESSWRAP PIPEWRAP",
        stream: "WRITEWRAP",
        worker: "WORKER MESSAGEPORT",
    }).flatMap(([name, types]) => types.split(" ").map((type) => [type, "external:" + name])),
);
export const externalGap = (type) => EXTERNAL.get(type);

const COLLECTION = /-(general|loaders|modules)$/;
// A frame of these is the machinery between the caller and its target, never the caller.
const MACHINERY = /^(@boilerplate-loaders|@boilerplate)\//;
const sources = new Map(); // script name → "<collection>/<module>/<path>", or null

// The logical path of a script when it is an existing file of a module that this thread loaded, else null. A collection can be
// a link into another repository, so the path is read from its end and not from ß.CWD. A file in documents/ is left out: its
// name can be the name of a record (@boilerplate/tooling/selftest-paths.mjs, publicPath).
function moduleSource(script) {
    if (sources.has(script)) return sources.get(script);
    let source = null;
    if (script.startsWith("file:")) {
        const file = fileURLToPath(script.split("?")[0]);
        const parts = file.split(path.sep);
        const core = parts.findLastIndex((part) => MACHINERY.test(part + "/"));
        const at = parts.findLastIndex((part, i) => COLLECTION.test(part) && ß.ModuleManager.getModuleContext(parts[i + 1])?.collection === part);
        if (core >= 0) source = parts.slice(core).join("/");
        else if (at >= 0 && parts[at + 2] !== "documents" && fs.existsSync(file)) source = parts.slice(at).join("/");
    }
    sources.set(script, source);
    return source;
}

// The source line that made the call a seam reports. "unknown": the nearest caller is no module file, for example a vm script.
export function callSite() {
    for (const { scriptName, lineNumber } of getCallSites(16)) {
        if (scriptName.startsWith("node:")) continue;
        const source = moduleSource(scriptName);
        if (source === null) return "unknown";
        if (!MACHINERY.test(source)) return source + ":" + lineNumber;
    }
    return "unknown";
}

// sha256 of the file's bytes: `files[<source>].sha256` of a selftest-snapshot/v1 of the same tree.
export function sourceSha256(module, file) {
    try {
        const { repository, collection } = ß.ModuleManager.getModuleContext(module);
        return createHash("sha256")
            .update(fs.readFileSync(path.join(repository, collection, module, file)))
            .digest("hex");
    } catch {
        return null;
    }
}
