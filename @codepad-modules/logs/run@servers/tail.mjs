// @DOC RPC handler to read last N lines from a log file using tail command
// Converts ANSI escape codes to HTML for display; defaults to 1000 lines
import { execFile } from "child_process";
import { promises as fs } from "fs";

const numLines = ß.CODEPAD_LOGLINES || 1000;

export default async function readLastLines({ filePath }) {
    const self = this;
    try {
        await fs.access(filePath);
    } catch {
        // Expected for projects that have no project.log — return empty rather than logging noise.
        return { content: "" };
    }

    return new Promise((resolve, reject) => {
        execFile("tail", ["-n", numLines, filePath], (error, stdout, stderr) => {
            if (error) {
                self.err(`Execution error: ${error.message}`);
                resolve({ content: "" });
                return;
            }
            if (stderr) {
                self.err(`stderr: ${stderr}`);
                resolve({ content: "" });
                return;
            }

            // Handle the case where the file is empty or `tail` returns no output
            if (!stdout) {
                resolve({ content: "" });
                return;
            }

            // Split stdout into lines and return an object with line numbers
            const content = self.fun.ansiToHtml(stdout.trim());
            resolve({ content });
        });
    });
}
