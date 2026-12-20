// @DOC `ß.import.call({ repository, collection, module, file, ...context}, ...fullpath)` dynamically loads an .mjs/.js/.json source file and returns an await-able promise with all exports. A failed import is fatal (exit 13).

import path from "node:path";
import * as print from "../logging/include/print.mjs";

const IMPORT_EXTENSIONS = [".js", ".mjs", ".json"];

const $RED = "\x1b[31m";
const $CLEAR = "\x1b[0m";

// Every file imported through here, by full path: () => its exports, with .context() the caller's context.
// Read by ß.import.imports() (diagnostics, documentation tooling).
const imports = {};

// Used by the master as well (core/thread-discovery.mjs), where no ß exists yet: nothing here may rely on it.
async function importFile(...args) {
    const global = (0, eval)("this");
    const fullpath = path.resolve(path.join(...args));

    const error = (msg) => {
        const module = this?.module || "ß";
        const b = global["ß"] || {};
        const prefix = b.THREAD_LOGGING_PREFIX || b.THREAD || "ß";
        print.lastWords($RED, prefix, module, "FATAL ERROR", msg, fullpath, $CLEAR);
        process.exit(13);
    };

    if (!IMPORT_EXTENSIONS.includes(path.extname(fullpath))) error("Illegal extension!");

    let me;
    try {
        me = await import(fullpath);
    } catch (err) {
        // The process exits right after (error() below): these are its last words.
        print.lastWords($RED, "Import failed!", fullpath, $CLEAR);
        // đ is a thread global (thread.mjs); the master has none.
        print.patiently(() => (global["đ"] || print.error)(err));
        error("EXIT");
    }
    imports[fullpath] = () => ({ ...me });
    imports[fullpath].context = () => this;

    return { ...me };
}

Object.defineProperty(importFile, "name", { value: "import" });

importFile.imports = () => imports;
export default importFile;
