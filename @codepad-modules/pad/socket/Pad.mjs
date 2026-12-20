// @DOC Socket handler for Pad component - provides getDocument, setDocument, prettier formatting, and script execution
// Supports running .js/.mjs via project's run.sh or node, and .sh scripts via bash

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { promises as fs } from "node:fs";
import { AnsiUp } from "ansi_up";
const ansiUp = new AnsiUp();

async function checkFileExists(filePath) {
    try {
        await fs.access(filePath);
        return true;
    } catch {
        return false;
    }
}

const execFileAsync = promisify(execFile);

async function execute({ cwd, cmd, args }) {
    let txt = "";
    try {
        const { stdout, stderr } = await execFileAsync(cmd, args, { cwd });
        if (stderr) txt += `stderr: ${stderr}\n`;
        txt += `\n${stdout}\n`;
    } catch (error) {
        txt += `Error: ${error.message}\n`;
    }
    return ansiUp.ansi_to_html(txt);
}

export default async function ({ _id, sid, lang }) {
    const error = (err) => {
        this.error(err);
        return { err };
    };
    const Pads = this.store.Pads;
    const Files = this.Files;
    const Projects = this.Projects;

    const socket = ß.io.sockets.sockets.get(sid);
    const Workspaces = this.Workspaces;

    // Resolved PER OPERATION, never captured: projects are discovered at runtime, so a snapshot
    // taken when this handler was created goes stale the moment one appears — the project would
    // be pickable and its tree would render, yet every operation here would reject its files
    // until the client reconnected. activeRoots() also excludes projects that failed to
    // activate, which must not confer filesystem authority.
    const roots = () => Projects.activeRoots();

    return {
        on: () => ({
            getDocument: async ({ pad }) => {
                if (!Files.validatePath(pad, roots)) return error("Invalid file path");
                const Pad = await Pads.getPad(pad, sid);
                if (!Pad) return error("Could not access the pad.");
                const { doc } = Pad.getDocument();
                return { content: doc };
            },
            setDocument: async ({ pad, content }) => {
                if (!Files.validatePath(pad, roots)) return error("Invalid file path");
                await Pads.updatePadContent(pad, sid, content);
                return {};
            },
            prettier: async ({ pad }) => {
                if (!Files.validatePath(pad, roots)) return error("Invalid file path");
                let raw = "";
                try {
                    raw = await fs.readFile(pad, "utf-8");
                } catch (err) {
                    this.error(`Error reading file ${pad}:`, err);
                    return { error: `Failed to read file: ${err.message}` };
                }
                const { content, mistakes } = await this.prettier({ filepath: pad, content: raw });

                if (mistakes) return { mistakes };

                await Pads.updatePadContent(pad, sid, content);

                return {};
            },
          	// run
            file: async ({ pad }) => {
                if (!Files.validatePath(pad, roots)) return error("Invalid file path");
                const workspace = socket.data.workspace;
                const projectdir = Workspaces.at(workspace).root();

                if (pad.toLowerCase().endsWith(".js") || pad.toLowerCase().endsWith(".mjs"))
                    if (await checkFileExists(projectdir + "/run.sh")) return { msg: await execute({ cwd: projectdir, cmd: "/bin/bash", args: [projectdir + "/run.sh", pad] }) };
                    else return { msg: await execute({ cwd: projectdir, cmd: "/bin/node", args: [pad] }) };

                if (pad.toLowerCase().endsWith(".sh")) return { msg: await execute({ cwd: path.dirname(pad), cmd: "/bin/bash", args: [pad] }) };

                return { msg: "No interpreter could be associated with this file extension." };
            },
        }),
    };
}
