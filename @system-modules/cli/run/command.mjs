// @DOC Processes CLI commands with colored output
/* eslint-disable no-unused-vars */
import { inspect } from "node:util";

// TEXT
const $BLACK = "\x1b[30m";
const $RED = "\x1b[31m";
const $GREEN = "\x1b[32m";
const $YELLOW = "\x1b[33m";
const $BLUE = "\x1b[34m";
const $MAGENTA = "\x1b[35m";
const $CYAN = "\x1b[36m";
const $WHITE = "\x1b[37m";

const $BRIGHT_BLACK = "\x1b[90m"; // Gray
const $BRIGHT_RED = "\x1b[91m";
const $BRIGHT_GREEN = "\x1b[92m";
const $BRIGHT_YELLOW = "\x1b[93m";
const $BRIGHT_BLUE = "\x1b[94m";
const $BRIGHT_MAGENTA = "\x1b[95m";
const $BRIGHT_CYAN = "\x1b[96m";
const $BRIGHT_WHITE = "\x1b[97m";

const $CLEAR = "\x1b[0m"; // Resets to default

// Backgrounds

const $BG_BLACK = "\x1b[40m";
const $BG_RED = "\x1b[41m";
const $BG_GREEN = "\x1b[42m";
const $BG_YELLOW = "\x1b[43m";
const $BG_BLUE = "\x1b[44m";
const $BG_MAGENTA = "\x1b[45m";
const $BG_CYAN = "\x1b[46m";
const $BG_WHITE = "\x1b[47m";

const $BG_BRIGHT_BLACK = "\x1b[100m"; // Gray background
const $BG_BRIGHT_RED = "\x1b[101m";
const $BG_BRIGHT_GREEN = "\x1b[102m";
const $BG_BRIGHT_YELLOW = "\x1b[103m";
const $BG_BRIGHT_BLUE = "\x1b[104m";
const $BG_BRIGHT_MAGENTA = "\x1b[105m";
const $BG_BRIGHT_CYAN = "\x1b[106m";
const $BG_BRIGHT_WHITE = "\x1b[107m";

function sortByKey(obj) {
    const o = {};
    for (const key of Object.keys(obj).sort()) if (obj[key] !== undefined) o[key] = obj[key];
    return o;
}

function formatValue(v) {
    if (v === undefined) return "undefined";
    if (v === null) return "null";
    if (typeof v === "string") return v;
    return inspect(v, { colors: true, depth: 4 });
}

export default async function ({ args, cwd, stdin, user }) {
    let cli;
    try {
        cli = await this.cli({ args, cwd, stdin, user });
    } catch (err) {
        const errMsg = $RED + (err.message || String(err)) + $CLEAR;
        return { response: errMsg + "\n" + $BRIGHT_RED + "... FAILED" + $CLEAR, exitCode: 1 };
    }

    if (Object.keys(cli).length > 0) {
        const values = Object.values(sortByKey(cli)).filter((e) => e !== undefined && e !== null);
        // Error-as-value contract: a clicmd hook reports a command failure by
        // returning an Error instance (throwing would be swallowed by the
        // hooks-loader wrapper and degrade to "Bad command" with no message).
        const errors = values.filter((v) => v instanceof Error);
        if (errors.length > 0) {
            const msg = errors.map((e) => $RED + (e.message || String(e)) + $CLEAR).join("\n");
            return { response: msg + "\n" + $BRIGHT_RED + "... FAILED" + $CLEAR, exitCode: 1 };
        }
        if (values.length > 0)
            return { response: values.map(formatValue).join("\n") + "\n" + $BRIGHT_GREEN + "... DONE" + $CLEAR, exitCode: 0 };
        return { response: $BRIGHT_YELLOW + "undefined" + "\n" + $BRIGHT_GREEN + "... DONE" + $CLEAR, exitCode: 0 };
    }

    const nfo = await this.nfo({ args });
    if (Object.keys(nfo).length > 0) {
        return { response: $BRIGHT_BLUE + "Commands for " + ß.STARTER + " " + ß.THREAD + "...\n\n	" + $BRIGHT_GREEN + Object.values(sortByKey(nfo)).join("\n	") + $CLEAR, exitCode: 0 };
    } else {
        const nfo = await this.nfo({ args: [] });
        if (Object.keys(nfo).length > 0) {
            return {
                response:
                    "\n" +
                    $BRIGHT_RED +
                    ß.STARTER +
                    " " +
                    ß.THREAD +
                    " - Bad command: " +
                    $WHITE +
                    (args[0] || "") +
                    "\n\n" +
                    $BRIGHT_BLUE +
                    "Commands for " +
                    ß.STARTER +
                    " " +
                    ß.THREAD +
                    "...\n\n	" +
                    $BRIGHT_GREEN +
                    Object.values(sortByKey(nfo)).join("\n	") +
                    $CLEAR,
                exitCode: 1,
            };
        }
    }
    return { response: $RED + ß.STARTER + " " + ß.THREAD + " - Bad command." + $CLEAR, exitCode: 1 };
}
