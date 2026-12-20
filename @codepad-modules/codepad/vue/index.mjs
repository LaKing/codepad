// @DOC Vue application entry point - initializes app with loading screen, then mounts main Codepad after socket connection
// Sequentially applies all main-compounds plugins to configure the Vue app instance
import Index from "./Codepad.vue";
import Loading from "@/socketio-client/Loading.vue";

import { createApp } from "vue";
import * as mains from "./main-compounds.mjs";
import "./global.css";

import { initConnection } from "@/socketio-client/Client.mjs";

let app = createApp(Loading);

app.mount("#app");
initConnection(async ({ socket }) => {

  	app.unmount();
    app = createApp(Index);

    for (const i of Object.keys(mains).sort()) await mains[i]({ app, socket });
    app.mount("#app");

  return { app };
});
