// @DOC Socket handler for Toolbar - executes registered shell scripts in project context
// Only allows execution of files registered as shell scripts (shell: true) in the file entries
import { spawn } from "child_process";
import path from "node:path";
import { AnsiUp } from "ansi_up";
const ansiUp = new AnsiUp();

export default async function ({ _id, sid, lang }) {
    const socket = ß.io.sockets.sockets.get(sid);
    const session = await socket.data?.getSession?.();
    const username = session?.username || "Codepad-user";
    const Workspaces = this.Workspaces;
    const Files = this.Files;
    const Projects = this.Projects;
    // Resolved PER OPERATION, never captured: projects are discovered at runtime, so a snapshot
    // taken when this handler was created goes stale the moment one appears — the project would
    // be pickable and its tree would render, yet every operation here would reject its files
    // until the client reconnected. activeRoots() also excludes projects that failed to
    // activate, which must not confer filesystem authority.
    const roots = () => Projects.activeRoots();

    return {
        on: () => ({
            click: async ({ action }) => {
                const workspace = socket.data.workspace;
                const Workspace = Workspaces.at(workspace);
                const root = Workspace.root();

                // Resolve the action to an absolute path within the project root
                const resolved = Files.validatePath(path.resolve(root, action), roots);
                if (!resolved) {
                    this.err("Toolbar action outside project boundary: " + action);
                    return { output: "Invalid action path", message: "REJECTED" };
                }

                // Verify the file is a registered shell script
                const entry = Files.get(resolved);
                if (!entry || !entry.shell) {
                    this.err("Toolbar action is not a registered shell script: " + resolved);
                    return { output: "Not a registered shell script", message: "REJECTED" };
                }

                return new Promise((resolve) => {
                    let output = "/bin/bash " + resolved + "\n";
                    let truncated = false;
                    const MAX_OUTPUT = 1024 * 1024; // 1 MiB in-heap cap

                    const options = {
                        cwd: root,
                        env: { USER_NAME: username, WORKING_DIRECTORY: root },
                        timeout: 31000, // node-level backstop if `timeout` itself hangs
                    };
                    // Bound execution with the `timeout` command (30s), cap the in-heap output
                    // buffer, and kill the child on client disconnect so a hanging/high-output
                    // script cannot leak a process or OOM the shared thread. (audit 2026-07-02 #021)
                    const x = spawn("timeout", ["30s", "/bin/bash", resolved], options);

                    let settled = false;
                    const onDisconnect = () => { try { x.kill("SIGTERM"); } catch { /* already gone */ } };
                    socket.on("disconnect", onDisconnect);
                    const finish = (result) => {
                        if (settled) return;
                        settled = true;
                        socket.off("disconnect", onDisconnect);
                        resolve(result);
                    };

                    const append = (data) => {
                        if (truncated) return;
                        output += data.toString();
                        if (output.length > MAX_OUTPUT) {
                            output = output.slice(0, MAX_OUTPUT) + "\n... [output truncated]";
                            truncated = true;
                            try { x.kill("SIGTERM"); } catch { /* already gone */ }
                        }
                    };
                    x.stdout.on("data", append);
                    x.stderr.on("data", append);

                    x.on("error", (err) => {
                        this.err(action + " spawn error: " + err.message);
                        finish({ output: ansiUp.ansi_to_html(output), message: action + " FAILED" });
                    });

                    x.on("exit", (code) => {
                        const html = ansiUp.ansi_to_html(output);
                        if (code === 0) {
                            this.msg(action + " OK");
                            finish({ message: action, output: html });
                        } else {
                            this.err(action + " FAILED with exit code " + code);
                            finish({ output: html, message: action + " FAILED with exit code " + code });
                        }
                    });
                });
            },
        }),
    };
}
