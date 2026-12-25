// @DOC One CLI call of stage-selftest-run.mjs to a thread of a stage instance: starts the client and tells a complete reply from a refused or a lost one.
import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";

// The thread's CLI from the instance root, as codepad, with the instance's pinned Node (stage-enter.sh).
const INNER = 'cd "$1" && source @boilerplate/tooling/stage-node-env.sh "$1" && exec "runtime/processes/cli/$2" "${@:3}"';
const ENTER = 'source "$1/stage-enter.sh" && stage_enter "$2" bash -c "$3" _ "$2" "${@:4}"';
// The last form ends each message of stage-enter.sh about a unit that it could not enter. Without it, the driver takes the
// answer of a stopped unit as a lost reply, and waits without a limit for tests that do not run.
const REFUSED = /ECONNREFUSED|ENOENT|No such file or directory|is not running, so there is no namespace|^stage-enter: .*; the command did not start$/m;

// With a failure the CLI returns the whole report inside one colour sequence (@system-modules/cli/run/command.mjs), so
// its first result line starts with ESC[31m and no anchored match would see it.
// eslint-disable-next-line no-control-regex
const plain = (text) => text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
// Complete only with the CLI's closing line, as a whole line: a truncated reply can hold that text inside another one.
const isComplete = (out) => /(^|\n)\.\.\. (DONE|FAILED)\n$/.test(out);

// { code, out, complete, refused }: `refused` when no process answers there.
// Pitfall: a client gets a session of its own (detached), so a Ctrl-C on the driver does not reach it. Its reply is
// the proof that the request ended; the driver never kills one.
export function call({ tooling, instance }, cliName, args) {
    const child = spawn("bash", ["-c", ENTER, "_", tooling, instance, INNER, cliName, ...args], { detached: true, stdio: ["ignore", "pipe", "pipe"] });
    const decoders = [new StringDecoder("utf8"), new StringDecoder("utf8")];
    let text = "";
    child.stdout.on("data", (chunk) => (text += decoders[0].write(chunk)));
    child.stderr.on("data", (chunk) => (text += decoders[1].write(chunk)));
    return new Promise((resolve) => {
        child.on("error", (error) => (text += error.message + "\n"));
        child.on("close", (code) => {
            const out = plain(text);
            const complete = isComplete(out);
            resolve({ code: code ?? 1, out, complete, refused: code !== 0 && !complete && REFUSED.test(out) });
        });
    });
}
