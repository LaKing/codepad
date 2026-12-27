// @DOC The syntax target of every Vite build (run@builder/build.mjs), kept apart so the selftest checks the value the build uses.
//
// Decision: es2022, not Vite's browser default. Below es2021 the build lowers logical assignment, and a minifier
// that gets it wrong (esbuild 0.25.9 did) turns a pattern of xterm.js 6.0, `let r;(P=>(…))(r||={})`, into an
// assignment to an undeclared name. In xterm that is requestMode (DECRQM, `CSI ? Ps $ p`), which Codex and the
// Antigravity CLI send at startup: the exception kills xterm's write loop and the codepad terminal shows nothing
// more until a page reload. Every browser the panels support runs es2022 natively.
export const BUILD_TARGET = "es2022";
