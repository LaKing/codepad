// @DOC Loads Roboto font via webfontloader
/**
 * plugins/webfontloader.js
 *
 * webfontloader documentation: https://github.com/typekit/webfontloader
 */

// Issue 0712#002: this compound re-runs on every app (re)mount (reconnect), and webfontloader
// appends a fresh Google Fonts <link> on every load() with no dedupe — N reconnects → N identical
// <link> elements + wf-loading/wf-active class churn. Font loading is window-scoped and
// app-independent, so guard it to run once per tab.
let _fontsLoaded = false;

export async function loadFonts() {
    if (_fontsLoaded) return;
    _fontsLoaded = true;
    const webFontLoader = await import(/* webpackChunkName: "webfontloader" */ "webfontloader");

    webFontLoader.load({
        google: {
            families: ["Roboto:100,300,400,500,700,900"],
        },
    });
}