// @DOC Assigns debug log function to global Ł symbol
export default function () {
    // @devlog-allowed the BROWSER-side definition of the published `Ł` global — the node one is `global["Ł"]` in @boilerplate-general/debug-logging/ß.devlog.mjs; this is the glyph's implementation, not a caller
    globalThis.Ł = console.log;
}
