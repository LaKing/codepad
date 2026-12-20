// @DOC Extracts caller module name from stack trace — "" inside a ß.confidential scope, where a stack line is payload text and no frame is parsed
import * as parser from "./include/error-stack-parser.mjs";

const index = 3 + process.cwd().split("/").length;

export default function () {
    return (ex = new Error()) => {
        // The frame above the one that created `ex`: called bare, that is the caller of this function; given an
        // Error, the caller of the function that built it (ß.sid builds one in its own accessor).
        const o = parser.second(ex);

        // A withheld frame (confidential scope) has no fileName, and this name ends up
        // in `ß.sid`'s log prefix — so it fails to "" rather than throwing or naming
        // a segment of a synthetic path.
        if (!o || !o.fileName) return "";

        return o.fileName.split("/")[index];
    };
}
