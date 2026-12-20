// @DOC CLI info help for exec command
export default async function ({ args }) {
    if (args.length > 0) return;
    return { exec: "exec [--system|--user <email>] FILE - execute the file within the thread context (--system: runAsSystem; --user: that user's permission context)" };
}
