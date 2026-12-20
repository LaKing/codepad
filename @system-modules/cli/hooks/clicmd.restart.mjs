// @DOC CLI command to cleanly respawn a thread via the master process (no crash backoff)
export default async function ({ args }) {
    if (args[0] !== "restart") return;

    const target = args[1] || ß.THREAD;
    if (!ß.thread.list().includes(target)) {
        return { restart: "Error: unknown thread '" + target + "' (threads: " + ß.thread.list().join(", ") + ")" };
    }

    // Delay the request so the CLI response reaches the client socket
    // before the master tells this thread to exit.
    setTimeout(() => ß.thread.restart(target), 250);

    return { restart: "restart of thread '" + target + "' requested — the master will respawn it" };
}
