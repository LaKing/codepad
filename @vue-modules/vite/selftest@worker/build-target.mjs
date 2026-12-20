// @DOC Selftest: the Vite build target keeps xterm.js's logical assignment intact (include/build-target.mjs).
// Minifies the pattern xterm 6.0's requestMode ships with the target the build uses and runs the result as
// strict code: below es2021, esbuild 0.25.9 drops the `let` and the call throws a ReferenceError.
import { transform } from "esbuild";
import { BUILD_TARGET } from "../include/build-target.mjs";

const SOURCE = `export function requestMode(e) { let r; ((P) => (P[(P.SET = 1)] = "SET"))(r ||= {}); return e + 1; }`;

export default async function () {
    const { code } = await transform(SOURCE, { minify: true, target: BUILD_TARGET, format: "esm" });
    const url = "data:text/javascript;base64," + Buffer.from(code).toString("base64");
    // @import-reviewed a data: URL of the code minified two lines above, in this function: it names no file and no module
    const { requestMode } = await import(url);
    if (requestMode(1) !== 2) throw new Error("minified requestMode returned a wrong value under target " + BUILD_TARGET);
}
