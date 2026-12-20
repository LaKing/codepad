// @DOC The fault-listener registry behind ß.faultListeners: đ, Đ and the unhandled-rejection trap hand each fault to the registered listeners before they print their box, and đ keeps what they answered as a receipt its caller can read.
// One registry per process. The three sinks import this file directly and ß.faultListeners.mjs publishes the
// same instance, so a listener registered through the global sees every fault, whichever file loads first.
//
// notify() is SYNCHRONOUS and runs before Đ's process.exit(101): a listener that must survive the exit (the
// devpanel-reporter's on-disk record) has to finish its work inside the call. Nothing asynchronous started
// there completes after a Đ.
import * as parser from "./error-stack-parser.mjs";

const listeners = [];
let notifying = false;
// The caller's err object → the receipt of its latest đ. Weak, so a receipt never keeps an error alive.
const receipts = new WeakMap();

export function register(listener) {
    if (typeof listener !== "function") throw new TypeError("ß.faultListeners.register expects a function");
    listeners.push(listener);
}

// The caller passes what its box prints: the (already redacted) headline and args, and the Error whose frames it
// renders — inside a confidential scope that is an Error built at the sink, and the parser withholds every frame
// field there anyway. A listener receives { source, headline, args, frames }; source is "đ", "Đ" or
// "unhandledRejection". A listener that throws is skipped: a fault report must never turn into a second fault. A
// fault raised WHILE a listener runs is not re-dispatched, so a listener's own failure cannot recurse into itself.
// Returns what the listeners answered (a recorder answers { persisted, retry, reason, … }; a listener that returns
// nothing or throws gives no answer), or null when the fault was not dispatched (re-entrant, or no listener).
export function notify(source, headline, args, error) {
    if (notifying || listeners.length === 0) return null;
    notifying = true;
    try {
        let frames = [];
        try {
            if (typeof error?.stack === "string") frames = parser.parse(error);
        } catch {
            // a stack the parser cannot read is reported without frames
        }
        const fault = { source, headline: String(headline), args, frames };
        const answers = [];
        for (const listener of listeners) {
            try {
                const answer = listener(fault);
                if (answer !== null && typeof answer === "object") answers.push(answer);
            } catch {
                // contained: see above
            }
        }
        return answers;
    } finally {
        notifying = false;
    }
}

// The receipt of a đ whose notify() ran (answers: null means it was not dispatched). Dropped wins: one recorder
// that failed is a reason to emit again, and a duplicate is absorbed by the recorder's own dedup.
export function verdict(answers) {
    if (answers === null) return listeners.length === 0 ? { state: "unrecorded", reason: "no-listener", answers: [] } : { state: "dropped", reason: "re-entrant", answers: [] };
    if (answers.some((answer) => answer.persisted === false && answer.retry === true)) return { state: "dropped", answers };
    if (answers.some((answer) => answer.persisted === true)) return { state: "recorded", answers };
    return { state: "unrecorded", reason: answers.length ? "excluded" : "no-answer", answers };
}

export function settle(err, value) {
    if (err !== null && (typeof err === "object" || typeof err === "function")) receipts.set(err, value);
}

// Called by đ before anything that can throw, so a receipt always belongs to the latest đ of that err.
// WeakMap.delete answers false for a primitive key; it never throws.
export function forget(err) {
    receipts.delete(err);
}

// What the latest đ of this err got: { state: "recorded" | "dropped" | "unrecorded", reason?, answers }, or null
// when it never went through đ, đ itself failed, or err is a primitive (nothing to key a receipt by).
export function receipt(err) {
    return err !== null && (typeof err === "object" || typeof err === "function") ? (receipts.get(err) ?? null) : null;
}
