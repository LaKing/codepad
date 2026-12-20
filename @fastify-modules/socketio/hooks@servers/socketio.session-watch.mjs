// @DOC Opens the session-watch namespace on every servers thread that serves socket.io.
/* global đ */
import { SESSION_WATCH, sessionWatch } from "../include/sessionWatch.mjs";

export default function ({ fastify, io }) {
    const fault = (error) => đ(error, "session watch: stored session not read");
    io.of(SESSION_WATCH).on("connection", sessionWatch({ fastify, cookieName: ß.SESSION_COOKIE_NAME, fault }));
}
