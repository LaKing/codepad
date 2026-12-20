// @DOC The process-wide switch of selftest observation: ß.selftest.observer, off unless a run asks for it, and the stream of one observed run
//
// Mechanism: every framework seam reads `ß.selftest?.observer?.active` and does nothing while it is null. ß.selftest.run({
// observe }) opens one account (observationAccount.mjs), the runner gives it each test, and close() writes the stream.
// Decision: this state belongs to the module and not to a registry. A seam cannot know which registry runs, and all of them,
// the isolated ones too, share one process: its listener methods, its memory and its count of started test bodies.
/* global ß */
import { randomUUID } from "node:crypto";
import { createAccount } from "./observationAccount.mjs";
import { OBSERVATION_SCHEMA, recordLine, unattributedLines } from "./observationRecord.mjs";

const DEFAULT_SETTLE_MS = 200;
const PROCESS = randomUUID().slice(0, 8);
let runs = 0;
let bodies = 0; // test bodies started in this process by any registry, observed or not

// Set-once holder, as include/fixtures.mjs has for the id factory: the database layer pushes in how to name a collection
// ({ names(), template(database, collection), version(database, collection) }), so this loader names no database factory.
const collections = { describe: null };
function registerCollections(describe) {
    for (const name of ["names", "template", "version"])
        if (typeof describe?.[name] !== "function") throw new Error("ß.selftest.observer.registerCollections: " + name + "() is required");
    if (collections.describe !== null && collections.describe !== describe) throw new Error("ß.selftest.observer is already wired to another database layer");
    collections.describe = describe;
}

export const observer = {
    active: null,
    registerCollections,
    // Starts a test body: in the frame of its record, or plainly when this run is not observed. ß.selftest.mjs calls it for
    // every body, so the count holds each test that can have left state in this process.
    body(test, fn) {
        bodies++;
        if (test !== null) return observer.active.run(test, fn);
        return observer.active === null ? fn() : observer.active.nest(fn);
    },
};

function refusal({ onRecord, settleMs } = {}) {
    if (typeof onRecord !== "function") return "observe needs { onRecord(line) }";
    if (settleMs !== undefined && !(Number.isInteger(settleMs) && settleMs >= 0)) return "observe.settleMs must be a whole number of milliseconds";
    if (ß.PROD === true) return "a production thread is not observed: the observation changes the listener methods of the whole thread";
    if (observer.active !== null) return "another observation is open in this process";
    return null;
}

// Opens an observation. Returns { error } when it is refused, else { begin(key, t), finish(test, entry), close() }.
export function openObservation(options) {
    const refused = refusal(options ?? {});
    if (refused !== null) return { error: refused };
    const { onRecord, settleMs = DEFAULT_SETTLE_MS } = options;
    const attempt = { process: PROCESS, run: ++runs };
    const id = [ß.THREAD ?? "thread", attempt.process, attempt.run].join("-");
    let account;
    try {
        account = createAccount({ id, describe: collections.describe });
    } catch (error) {
        return { error: "the observation could not start: " + error.message };
    }
    observer.active = account;

    // Ends the observation, then writes the stream: the run line, one line for each test, one for each call of nobody, the end
    // line. Only the `end` line makes the stream final, so a failure leaves it out. Never rejects; returns the failure as text, or null.
    async function close() {
        try {
            await account.settle(settleMs);
            account.seal(bodies);
        } catch (error) {
            return "the observation could not be closed: " + error.message;
        } finally {
            account.stop();
            observer.active = null;
        }
        try {
            onRecord({ schema: OBSERVATION_SCHEMA, line: "run", id, application: ß.STARTER ?? null, thread: ß.THREAD ?? null, attempt });
            for (const test of account.tests) onRecord(recordLine(test, await account.data(test)));
            const calls = unattributedLines(account.unattributed);
            for (const line of calls) onRecord(line);
            onRecord({ line: "end", id, records: account.tests.length, unattributed: calls.length });
            return null;
        } catch (error) {
            return "the observation could not be written: " + error.message;
        }
    }

    return { begin: (key, t) => account.begin(key, t, bodies), finish: account.finish, close };
}
