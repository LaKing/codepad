// @DOC Registers Vuetify plugins in Vue application
import { registerPlugins } from "../plugins/index.mjs";

export default function ({ app }) {
    registerPlugins(app);
}