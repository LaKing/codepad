// @DOC Environmental constants module: publishes the URL of the HEXHASH_HOSTNAME default on the module context
// The constants are ß.*.mjs primitives whose members are plain values, so a file URL cannot ride on them. A
// selftest's child process with no ß (document-id selftest@worker/hash-namespace) imports the default from here.
export default async function () {
    return {
        hexhashHostnameURL: new URL("./ß.HEXHASH_HOSTNAME.mjs", import.meta.url).href,
    };
}
