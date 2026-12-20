// @DOC Registers Vuetify button component library
import MainButton from "./components/main-button.vue";
import IconButton from "./components/icon-button.vue";
import MenuButton from "./components/menu-button.vue";
import MenuButtonItem from "./components/menu-button-item.vue";

import TickButton from "./components/tick-button.vue";
import TickIconButton from "./components/tick-icon-button.vue";

export default function ({ app }) {
    app.component("MainButton", MainButton);
    app.component("IconButton", IconButton);
    app.component("MenuButton", MenuButton);
    app.component("MenuButtonItem", MenuButtonItem);
    app.component("TickButton", TickButton);
    app.component("TickIconButton", TickIconButton);
}
