// @DOC Registers splitpanes layout components for Vue
import { Splitpanes, Pane } from "splitpanes";
//import "splitpanes/dist/splitpanes.css";
import "./splitpanes.css";

export default function ({ app }) {
    app.component("splitpanes", Splitpanes);
    app.component("pane", Pane);
}
