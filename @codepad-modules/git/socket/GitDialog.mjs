// @DOC Socket handler for GitDialog - provides history, diff, and restore operations for file version control
// history: returns commit log; diff: shows changes between commits; restore: reverts file to historical version
import path from "node:path";

export default async function ({ _id, sid, lang }) {
    const Operations = this.run.Operations;
    const Diff = this.run.diff;
    const Workspaces = this.Workspaces;
	const Pads = this.Pads;
  
    const error = (err) => {
        this.error(err);
        return { err };
    };

    return {
        on: () => ({
            history: async ({ pad }) => {
                const roots = Workspaces.list().map((w) => Workspaces.at(w).root());
                const root = roots.find((i) => i && pad.startsWith(i + "/"));
                // Guard an out-of-root/forged pad — path.relative(undefined, pad) would throw. (audit #013 review-fix)
                if (!root) return { history: [] };
                const file = path.relative(root, pad);

                return { history: await Operations.getFileHistory(root, file) };
            },
            diff: async ({ pad, hash }) => {
                const roots = Workspaces.list().map((w) => Workspaces.at(w).root());
                const root = roots.find((i) => i && pad.startsWith(i + "/"));
                if (!root) return { difference: "" };
                const file = path.relative(root, pad);

                // getFileDiff now returns null on a git failure (e.g. the first commit has no
                // parent, so hash+"^" fails); coalesce to "" so Diff still renders the whole file
                // as added for the initial revision instead of throwing. (audit #018/#013)
                const oldContent = (await Operations.getFileDiff(root, file, hash + "^")) ?? "";
                const newContent = (await Operations.getFileDiff(root, file, hash)) ?? "";
                const { difference } = await Diff({ oldContent, newContent });
                return { difference };
            },
            restore: async ({ pad, hash }) => {
                const roots = Workspaces.list().map((w) => Workspaces.at(w).root());
                const root = roots.find((i) => i && pad.startsWith(i + "/"));
                if (!root) return error("restore - unknown workspace for pad");
                const file = path.relative(root, pad);
                const content = await Operations.getFileDiff(root, file, hash);

                // Abort on a failed/absent git read — never turn a git error (bad/forged hash, a
                // commit predating the file) into a destructive restore-to-empty that wipes the
                // live shared CRDT doc and unlinks the file on disk. (audit 2026-07-02 #013)
                if (content === null || content === undefined) return error("restore - git read failed");

                const ok = await Pads.updatePadContent(pad, sid, content);
                if (ok === false) return error("restore - file write failed");

                return {};
            },
        }),
    };
}
