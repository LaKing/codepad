// @DOC Extracts caller filename from stack trace
import * as parser from "./include/error-stack-parser.mjs";

const index = 5 + process.cwd().split("/").length;

export default function () {
    return (ex = new Error()) => {
        // The frame above the one that created `ex`: called bare, that is the caller of this function; given an
        // Error, the caller of the function that built it (ß.sid builds one in its own accessor).
        const o = parser.second(ex);

        if (!o || !o.fileName) return "";

        const pathParts = o.fileName.split("/");
        if (!pathParts[index]) return "";

        const queryParts = pathParts[index].split("?");
        if (!queryParts[0]) return "";

        return queryParts[0];
    };
}
