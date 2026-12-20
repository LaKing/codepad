// @DOC Socket handler for Subtree component - provides openfile (returns full path) and opendir (clones workspace)
export default async function ({ _id, sid, lang }) {
    const socket = ß.io.sockets.sockets.get(sid);
    const Workspaces = this.Workspaces;
    return {
        on: () => ({
            openfile: ({ file }) => {
                const workspace = socket.data.workspace;
                const root = Workspaces.at(workspace).root();
                // Without these checks an unknown workspace produced the truthy string
                // "undefined/<file>", which the client's `if (url)` guard happily opened.
                if (!root || typeof file !== "string" || !file || file.includes("\0"))
                    return { url: null, err: "Unknown workspace or invalid file" };
                return { url: root + "/" + file };
            },
            opendir: ({ dir }) => {
                const workspace = socket.data.workspace;
                // clone() returns null when the workspace is unknown or the store is at capacity —
                // do not build "/workspace/null" out of it.
                const cloned = Workspaces.clone(workspace);
                if (!cloned) return { url: null, err: "Could not open a new workspace window" };
                return { url: "/workspace/" + cloned };
            },
        }),
    };
}
