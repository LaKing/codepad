// @DOC Selftest: the Vite build target keeps xterm.js's logical assignment intact (include/build-target.mjs).
// Lowers and minifies the pattern xterm 6.0's requestMode ships, with the target and the two tools the build uses,
// and runs the result as strict code: a dropped `let` makes the call throw a ReferenceError.
import { minify, transformWithOxc } from "vite";
import { BUILD_TARGET } from "../include/build-target.mjs";

const SOURCE = `export function requestMode(e) { let r; ((P) => (P[(P.SET = 1)] = "SET"))(r ||= {}); return e + 1; }`;

export default async function () {
    const lowered = await transformWithOxc(SOURCE, "request-mode.js", { target: BUILD_TARGET });
    const { code, errors } = await minify("request-mode.js", lowered.code, { module: true });
    if (errors?.length) throw new Error("minify reported " + errors[0].message);
    const url = "data:text/javascript;base64," + Buffer.from(code).toString("base64");
    // @import-reviewed a data: URL of the code minified above, in this function: it names no file and no module
    const { requestMode } = await import(url);
    if (requestMode(1) !== 2) throw new Error("minified requestMode returned a wrong value under target " + BUILD_TARGET);
}
