// @DOC Registers context menu plugin and directive for Vue
import ContextMenuPlugin from "./plugins/ContextMenuPlugin.mjs";
import ContextMenuDirective from "./directives/ContextMenuDirective.mjs";

export default function ({ app }) {
    app.use(ContextMenuPlugin);
    app.use(ContextMenuDirective);
}
