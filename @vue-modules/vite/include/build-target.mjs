// @DOC The esbuild target of every Vite build (run@builder/build.mjs), kept apart so the selftest checks the value the build uses.
//
// Decision: es2022, not Vite 6's default (es2020 + edge88/firefox78/chrome87/safari14). Below es2021 esbuild
// lowers logical assignment, and esbuild 0.25.9 miscompiles a pattern xterm.js 6.0 ships in its already
// minified bundle: `let r;(P=>(…))(r||={})` becomes `(void 0||(r={}))` with the `let` dropped, so the
// assignment hits an undeclared name and throws a ReferenceError in strict module code. In xterm that is
// requestMode (DECRQM, `CSI ? Ps $ p`), which Codex and the Antigravity CLI send at startup: the exception
// kills xterm's write loop and the codepad terminal shows nothing more until a page reload.
// Every browser the panels support runs es2022 natively.
export const BUILD_TARGET = "es2022";
