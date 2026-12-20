// @DOC CLI info help for eval command
export default async function ({ args }) {
    if (args.length > 0) return;
    return { eval: "eval [--system|--user <email>] CODE - evaluate code inline (--system: runAsSystem; --user: run in that user's permission context)" };
}
