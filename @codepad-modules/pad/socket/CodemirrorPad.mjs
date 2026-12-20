// @DOC Socket handler for CodeMirror collaborative editing - manages document sync via collab protocol
// Events: getDocument, pushUpdates, pullUpdates, escape; handles disconnect cleanup

// Reject an abnormally large pushUpdates payload — a single huge insert changeset is the memory
// amplifier for the collab-history growth DoS. Legit editor syncs are tiny. (audit 2026-07-02 #015)
const MAX_PUSH_BYTES = 1_000_000;

export default async function ({ _id, sid, lang }) {
    const socket = ß.io.sockets.sockets.get(sid);
    const error = (err) => {
        this.error(err);
        return { err };
    };

    const Pads = this.store.Pads;
    const Files = this.Files;
    const Projects = this.Projects;

    // Resolved PER OPERATION, never captured: projects are discovered at runtime, so a snapshot
    // taken when this handler was created goes stale the moment one appears — the project would
    // be pickable and its tree would render, yet every operation here would reject its files
    // until the client reconnected. activeRoots() also excludes projects that failed to
    // activate, which must not confer filesystem authority.
    const validate = (pad) => Files.validatePath(pad, Projects.activeRoots());

    socket.on("disconnect", () => {
        Pads.disconnect(sid);
    });

    return {
        on: () => ({
            getDocument: async ({ pad }) => {
                // pad is in absolute path
                if (!validate(pad)) return error("Invalid file path: " + pad);
                socket.data.pad = pad;

                socket.data.project = Projects.list().find((p) => {
                    const root = Projects.getRoot(p);
                    return pad.startsWith(root + "/");
                });

                const Pad = await Pads.getPad(pad, sid);
                if (!Pad) return error("Could not create pad.");

                const { version, doc } = Pad.getDocument();
                const details = Files.get(pad) || {};

                return { version, doc, readonly: details.readonly };
            },
            pushUpdates: async ({ pad, version, updates }) => {
                if (!validate(pad)) return error("Invalid file path");
                if (!Array.isArray(updates) || JSON.stringify(updates).length > MAX_PUSH_BYTES) return error("pushUpdates - payload too large");
                let Pad = await Pads.getPad(pad, sid);
                if (!Pad) return error("pushUpdates - No Pad instance: " + pad);
                const { success } = Pad.pushUpdates({ version, updates });
                if (!success) return error("pushUpdates failed");

                if (!(await Pads.pushUpdatePad(pad, sid))) return error("pushUpdates file write failed");
                return { success };
            },
            pullUpdates: async ({ pad, version }) => {
                if (!validate(pad)) return error("Invalid file path");
                let Pad = await Pads.getPad(pad, sid);
                if (!Pad) return error("pullUpdates - No Pad instance: " + pad);
                const { updates } = Pad.pullUpdates({ version });
                return { updates };
            },
            escape: async ({ pad }) => {
                if (!validate(pad)) return error("Invalid file path");
                Pads.leavePad(pad, sid);
                return {};
            },
        }),
    };
}
