// @DOC Registers Vuetify and loads fonts
import { loadFonts } from "./webfontloader.mjs";
import vuetify from "./vuetify.mjs";

export function registerPlugins(app) {
    loadFonts();
    app.use(vuetify);
}
