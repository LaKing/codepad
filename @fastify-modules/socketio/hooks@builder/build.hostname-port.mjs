// @DOC Provides socket.io hostname and port for Vue builds
export default async function ({ buildname, serve, name, lang }) {
    if (!serve) return {};

    const SERVER_PORT = ß.PUBLIC_PORT;
    const HOSTNAME = ß.VITE_SERVE_BUILDNAME ? ß.VITE_SERVE_BUILDNAME + "." + ß.HOSTNAME : ß.HOSTNAME;

    return { SOCKETIO_HOSTNAME: HOSTNAME, SOCKETIO_SERVER_PORT: SERVER_PORT };
}
