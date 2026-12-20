// @DOC The master's give-up record: `<run>/gave-up.<master pid>.list`, one `<thread>\t<lifecycle>\t<reason>` line per thread this master stopped waiting for, read by tooling/ready.sh, verify.sh and reload.sh so they stop waiting at once instead of running out their budget.
/* @DOC
## Give-up record

Every record in the current run belongs to the current boot. It outlives its master (an essential crash records and
exits). The master withdraws an entry when it forks that thread again, and the whole file on a deliberate stop
(`starter.mjs`, shutdown with code 0), so the run `current` still names during a restart reports no failure; a failed
boot keeps it. `starter.sh --run-log` clears a reused run before any master starts.

A master never removes another master's file: the masters of one launcher share the run directory and start
concurrently, and an essential give-up is recorded without backoff, so a sibling's record may already be present.
*/
import fs from "node:fs";
import * as print from "../logging/include/print.mjs";

// lifecycleOf(thread): the thread's lifecycle for the second column. A failing write is reported and never thrown:
// the record is a convenience for the waiting tools, and the supervisor calls this from its crash handling.
export function createGiveUpRecord({ file, lifecycleOf = () => "service", log = print.lines }) {
    const gaveUp = new Map(); // thread → reason

    function write() {
        try {
            if (gaveUp.size === 0) return fs.rmSync(file, { force: true });
            const lines = [...gaveUp].map(([thread, reason]) => `${thread}\t${lifecycleOf(thread)}\t${reason.replace(/[\t\r\n]+/g, " ")}`);
            // Renamed into place, so a reader never sees a half-written list.
            fs.writeFileSync(file + ".tmp", lines.join("\n") + "\n");
            fs.renameSync(file + ".tmp", file);
        } catch (e) {
            log.error("#", "give-up record: " + (e?.message || e));
        }
    }

    return {
        record(thread, reason) {
            gaveUp.set(thread, reason);
            write();
        },
        withdraw(thread) {
            if (gaveUp.delete(thread)) write();
        },
        clear() {
            gaveUp.clear();
            write();
        },
        entries: () => new Map(gaveUp),
    };
}
