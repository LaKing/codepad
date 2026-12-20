// @DOC Named exit codes, read from core/exit-codes.sh (the launcher sources the same file): the no-restart application codes, the task-failure verdict, and the validation of a thread's application:stop request.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Parsed, not duplicated: the launcher, the unit renderer and the master must agree on the set.
export function readExitCodes(file = path.join(path.dirname(fileURLToPath(import.meta.url)), "exit-codes.sh")) {
    const values = {};
    let list = null;
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
        const number = /^(BP_EXIT_[A-Z_]+)=(\d+)\s*$/.exec(line.trim());
        if (number) values[number[1]] = Number(number[2]);
        const set = /^BP_NO_RESTART_EXIT_CODES="([\d ]*)"\s*$/.exec(line.trim());
        if (set) list = set[1].split(" ").filter(Boolean).map(Number);
    }
    if (!list || list.length === 0) throw new Error("exit-codes.sh: missing BP_NO_RESTART_EXIT_CODES");
    for (const code of list) {
        if (!Number.isInteger(code) || code < 1 || code > 125) throw new Error("exit-codes.sh: no-restart code out of range: " + code);
    }
    return { values, noRestart: Object.freeze(list) };
}

const CODES = readExitCodes();
export const NO_RESTART_EXIT_CODES = CODES.noRestart;
export const DATABASE_BACKUP_FAILED = CODES.values.BP_EXIT_DATABASE_BACKUP_FAILED;
if (!NO_RESTART_EXIT_CODES.includes(DATABASE_BACKUP_FAILED)) throw new Error("exit-codes.sh: BP_EXIT_DATABASE_BACKUP_FAILED must be a no-restart code");
// A task's failure verdict (child-process-ipc.mjs): one thread's status. In the no-restart set a thread could stop the whole application with it.
export const TASK_FAILED = CODES.values.BP_EXIT_TASK_FAILED;
if (!Number.isInteger(TASK_FAILED) || NO_RESTART_EXIT_CODES.includes(TASK_FAILED))
    throw new Error("exit-codes.sh: BP_EXIT_TASK_FAILED must be a number outside the no-restart codes");

// The master accepts a thread's stop request only for a no-restart code with a reason, so a
// thread can never pick an arbitrary status (or 0) for the whole application.
export function applicationStopRequest(argument) {
    const code = argument?.code;
    const reason = argument?.reason;
    if (!NO_RESTART_EXIT_CODES.includes(code)) return null;
    if (typeof reason !== "string" || reason.trim() === "") return null;
    const thread = typeof argument?.thread === "string" ? argument.thread : "unknown";
    return { code, reason: reason.replace(/[\r\n]+/g, " ").slice(0, 2000), thread };
}
