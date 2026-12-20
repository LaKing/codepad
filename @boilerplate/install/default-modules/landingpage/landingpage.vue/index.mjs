// @DOC Landingpage Vue app entry point with main compounds
//export default function() {}

import App from "@/Index.vue";
import { createApp } from "vue";
import * as mains from "@/main-compounds.mjs";
import "@/global.css";

const app = createApp(App);

for (const i of Object.keys(mains).sort()) mains[i]({ app })


app.mount("#app");