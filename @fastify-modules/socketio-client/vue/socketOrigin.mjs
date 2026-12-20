// @DOC Where the page's socket.io server is, for the application socket (Client.mjs) and the session watch (pageSessionWatch.mjs).
import ß from "@/boilerplate/boilerplate.mjs";

export const socketOptions = {
    secure: true,
    withCredentials: true,
};

// "" is the page's own origin; a serve build gets the host and port injected (@fastify-modules/socketio build.hostname-port.mjs).
export function socketOrigin() {
    if (typeof ß.SOCKETIO_HOSTNAME === "undefined" || typeof ß.SOCKETIO_SERVER_PORT === "undefined") return "";
    return "https://" + ß.SOCKETIO_HOSTNAME + ":" + ß.SOCKETIO_SERVER_PORT;
}
