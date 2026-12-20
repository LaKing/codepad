// @DOC The page's one session watch, for a signed-in page without an application socket (the login thread's pages). It opens nothing until start().
/* global window */
import { io } from "socket.io-client";
import { socketOptions, socketOrigin } from "./socketOrigin.mjs";
import { createSessionWatch } from "./sessionWatch.mjs";

// import { pageSessionWatch } from "@/socketio-client/pageSessionWatch.mjs";
export const pageSessionWatch = createSessionWatch({
    open: () => io(socketOrigin() + "/session-watch", socketOptions),
    leave: () => window.location.replace("/"),
});
