// @DOC The eval/exec answer when writes of a --system invocation left no activity row: an Error (exit 1) naming the run, the targets and the snippet's own output.
// Sync + pure. `principal` is the declared operator (ambient-context include/principal.mjs) read after the snippet settled;
// database run/operation.mjs pushed one `{ database, collection, id, reason }` per write whose row was not written. The
// writes themselves stand. No log line here: persist already logged each failure once, exactly as for a user's write.
import { inspect } from "node:util";

export default function principalFailure(principal, result) {
    const failures = principal?.failures;
    if (!Array.isArray(failures) || failures.length === 0) return null;
    const targets = failures.map((f) => f.database + "." + f.collection + " " + (f.id ?? "?") + " (" + f.reason + ")");
    const output = result === undefined ? "undefined" : typeof result === "string" ? result : inspect(result, { depth: 4 });
    const head = failures.length + " write(s) of " + principal.kind + ":" + principal.name + " (run " + principal.run + ") left no activity row; the writes stand: ";
    return new Error(head + targets.join("; ") + "\n" + output);
}
