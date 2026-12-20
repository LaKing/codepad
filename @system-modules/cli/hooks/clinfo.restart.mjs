// @DOC CLI info help for restart command
export default async function ({ args }) {
    if (args.length > 0) return;
    return { restart: "restart [THREAD] - cleanly respawn a thread via the master (defaults to this thread)" };
}
