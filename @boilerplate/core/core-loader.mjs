// @DOC Loads ß.*.mjs files into global namespace
/* @DOC
## Core Loader
Loads `ß.*.mjs` files from module directories into the global ß namespace.

### Recursive File Naming Convention
- `ß.functionName.mjs` → exports to `ß.functionName`
- `ß.Namespace.subName.mjs` → exports to `ß.Namespace.subName` building a deep namespace tree dynamically.

### Export Behavior
- Named function export: Function bound to context, assigned directly
- Unnamed (default or anonymus) function export: Function is called, return value assigned
- Additional named exports: Attached as properties of the main export
*/

/*
- eliminate the need or the use of the distinction of Unnamed (default or anonymus) or named functions.
- eventually add some type support, and make sure primitives dont get properties. 
*/


import * as fs from "node:fs";
import * as path from "node:path";
import importFile from "./import.mjs";
import * as print from "../logging/include/print.mjs";

const β = Symbol.for("β");

const $RED = "\x1b[31m";
const $CLEAR = "\x1b[0m";

// First file that defined each ß.<name>. Lets allocateFile tell a
// benign same-file re-entry (the sanctioned overlay — e.g. @boilerplate/logging
// is CoreLoaded at bootstrap AND again in the module wave) from a real
// cross-module namespace collision whose loser would otherwise vanish silently.
const definedFiles = new Map();

function isDir(path) {
    // existsSync follows the link, so a dangling symlink already returns false
    // here; the try/catch is belt-and-braces for a link→link→missing chain or a
    // race between existsSync and realpathSync.
    if (!fs.existsSync(path)) return false;
    try { return fs.lstatSync(fs.realpathSync(path)).isDirectory(); }
    catch { return false; }
}

// access an object, find by property path array, create in-between nesting, return if end is open
function prepOp(obj = {}, arr = []) {
    // recursion ends
    if (arr.length === 1 && !Object.isExtensible(obj)) print.out("WARNING @core-loader, Object is not extensible for ", arr[0]);
    if (arr.length === 1) return obj[arr[0]] === undefined && Object.isExtensible(obj);
    // create corresponding object
    if (obj[arr[0]] === undefined) obj[arr[0]] = {};
    return prepOp(obj[arr[0]], arr.slice(1));
}

function assign(obj, arr, value) {
    // recursion ends
    if (arr.length === 1) return (obj[arr[0]] = value);
    // dive in
    return assign(obj[arr[0]], arr.slice(1), value);
}

// list and load a directory of files
export async function allocateDir(pathObject = {}) {
    // allocate a property a function
    const allocateFile = async (dir, file) => {
        const filePath = path.join(dir, file);
        const context = this || pathObject;

        const { repository, collection, module } = context;

        const propertyPathArray = file.split(".").slice(1, -1);
        const key = propertyPathArray.join(".");

        if (!prepOp(ß, propertyPathArray)) {
            // Namespace collision: a DIFFERENT file claiming a name
            // an earlier FILE already defined is a real, load-order-decided
            // collision whose losing surface silently goes missing at runtime —
            // surface it loudly (boot-time, once per collision; this is the
            // likeliest failure when adding a module, e.g. the June ß.fs case).
            // Silent for a same-file re-entry (the sanctioned logging overlay) and
            // for a bootstrap-set global overlaid by its module file (ß.CWD/NAME/
            // THREAD/THREADS — not defined via the loader, so not in definedFiles).
            if (definedFiles.has(key) && definedFiles.get(key) !== filePath) {
                print.error($RED, ß.THREAD, module || "ß", "core-loader: ß." + key + " already defined — skipping", filePath, "(first defined by", definedFiles.get(key), ")", $CLEAR);
            }
            // The same loss with no first FILE to name: the name is already a member of a namespace a file
            // defined (ß.fs answers node:fs's whole surface, so ß.fs.rm.mjs can never land). Top-level names
            // stay silent, as above: a bootstrap-set global is overlaid by its fallback file on purpose.
            const parent = propertyPathArray.slice(0, -1).join(".");
            if (!definedFiles.has(key) && propertyPathArray.length > 1 && definedFiles.has(parent)) {
                print.error($RED, ß.THREAD, module || "ß", "core-loader: ß." + key + " is already a member of ß." + parent + " — skipping", filePath, $CLEAR);
            }
            return;
        }
        definedFiles.set(key, filePath);

        const exports = await importFile.call({ ...context, file }, filePath);

        if (!exports.default) {
            print.lastWords($RED, ß.THREAD, module || "ß", "FATAL ERROR in CoreLoader.allocateFile(" + file + ") - no export default", $CLEAR);
            process.exit(50);
        }

        let member = exports.default;

        // named functions are taken as they are, unnamed functions get called, and their return value is allocated in the ß variable
        if (typeof member === "function") {
            if (member.name === "default") {
                try {
                    member = await member.call(context);
                    if (typeof member === "function") {
                        member[β] = () => ({ repository, collection, module, file });
                        Object.defineProperty(member[β], "name", { value: "getCoreCalledResource " + [repository, collection, module, file].join(" | "), writable: false });
                    }
                } catch (e) {
                    print.lastWords("Error in core-loader calling", file);
                    Đ(e);
                }
            } else {
                if (this !== undefined) member = member.bind(this);
                Object.defineProperty(member, "name", { value: key, writable: false });
                member[β] = () => ({ repository, collection, module, file });
                Object.defineProperty(member[β], "name", { value: "getCoreFunctionResource " + [repository, collection, module, file].join(" | "), writable: false });
            }
        }

        const { default: procedure, ...others } = exports;
        void procedure;

        for (const i in others)
            if (typeof others[i] === "function") {
                let fn = others[i];
                if (this !== undefined) fn = others[i].bind(this);
                Object.defineProperty(fn, "name", { value: key + "." + i, writable: false });
                fn[β] = () => ({ ...context, file });
                Object.defineProperty(fn[β], "name", { value: "getCoreOverlayResource " + [repository, collection, module, file].join(" / "), writable: false });
                member[i] = fn;
            } else member[i] = others[i];

        assign(ß, propertyPathArray, member);

        return { [key]: member };
    };

    const dir = path.join(...Object.values(pathObject));
    // must be a directory
    if (!isDir(dir)) return print.error("Error in ß.CoreLoader, argument object does not represent a valid directory:", dir);

    // Parent namespaces must load before their children: "ß.fs.mjs" before
    // "ß.fs.isFile.mjs". Plain lexical order loads most children first, which
    // pre-creates the parent as a bare {} in prepOp — the base file is then
    // skipped as "already defined" and its exports are silently lost.
    const list = fs
        .readdirSync(dir, "utf8")
        .filter((f) => f.startsWith("ß.") && f.endsWith(".mjs"))
        .sort((a, b) => a.split(".").length - b.split(".").length || a.localeCompare(b));
    const members = {};
    for (const file of list) Object.assign(members, await allocateFile(dir, file));
    return members;
}

export default allocateDir;
