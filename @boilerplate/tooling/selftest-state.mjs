// @DOC What an affected selftest run leaves for the next one: the unresolved tests of the state file and the release proof of an earlier full run, both safe when two runs overlap.
import fs from "node:fs";
import path from "node:path";
import { serializeReceipt } from "./release-receipt.mjs";

export const STATE_SCHEMA = "selftest-affected-state/v1";
const PROOF = "tested-release.sha256";
const LOCK_MS = 10000;

export const pairId = ({ thread, key }) => thread + "\0" + key;

// { unresolved: [{ thread, key, outcome: "failed" | "interrupted", reason, run }] }, with `corrupt` when the file says nothing
// usable. `run` names the run that wrote the entry.
export function readState(file) {
    if (!fs.existsSync(file)) return { unresolved: [] };
    const isText = (value) => typeof value === "string" && value !== "";
    const isEntry = (e) => isText(e?.thread) && isText(e.key) && e.key.includes("/") && isText(e.run) && ["failed", "interrupted"].includes(e.outcome);
    try {
        const { schema, unresolved } = JSON.parse(fs.readFileSync(file, "utf8"));
        if (schema === STATE_SCHEMA && Array.isArray(unresolved) && unresolved.every(isEntry)) return { unresolved };
    } catch {
        // as a file of another form
    }
    return { unresolved: [], corrupt: true };
}

// Runs `action` alone among the runs of one instance. It holds the lock for a few file operations and never while tests run,
// so a lock that stays belongs to a killed run.
function alone(directory, action) {
    fs.mkdirSync(directory, { recursive: true });
    const lock = path.join(directory, "lock");
    for (let end = Date.now() + LOCK_MS; ; ) {
        try {
            fs.mkdirSync(lock);
            break;
        } catch (err) {
            if (err.code !== "EEXIST") throw err;
        }
        if (Date.now() < end) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
        else {
            fs.rmSync(lock, { recursive: true, force: true });
            end = Date.now() + LOCK_MS;
        }
    }
    try {
        return action();
    } finally {
        fs.rmSync(lock, { recursive: true, force: true });
    }
}

// Writes what run `run` knows now: `put` replaces its own entries. `seen` are the entries of its plan, given when it ends: those
// of the pairs in `drop` are resolved, and those of the pairs in `put` continue in its own entry, which stays a failure when
// one of them was. Each run has entries of its own, so two runs of one test never remove each other's mark. The file is read
// again each time: what another run wrote since the plan stays. Returns the entries that concern this run.
export function updateState({ directory, file, run, seen = [], drop = new Set(), put }) {
    const entryId = (entry) => pairId(entry) + "\0" + entry.run;
    const isPut = new Set(put.map(pairId));
    const ended = new Set(seen.filter((entry) => drop.has(pairId(entry)) || isPut.has(pairId(entry))).map(entryId));
    const known = new Set(seen.map(entryId));
    return alone(directory, () => {
        const current = readState(file).unresolved.filter((entry) => entry.run !== run);
        const failures = new Map(current.filter((entry) => ended.has(entryId(entry)) && entry.outcome === "failed").map((entry) => [pairId(entry), entry]));
        const own = put.map((entry) => ({ ...(entry.outcome === "failed" ? entry : (failures.get(pairId(entry)) ?? entry)), run }));
        const others = current.filter((entry) => !ended.has(entryId(entry)));
        fs.mkdirSync(path.dirname(file), { recursive: true });
        // Renamed into place: a run that is killed while it writes must not leave a half file.
        fs.writeFileSync(file + ".new", serializeReceipt({ schema: STATE_SCHEMA, unresolved: [...others, ...own] }));
        fs.renameSync(file + ".new", file);
        return [...others.filter((entry) => known.has(entryId(entry))), ...own];
    });
}

// Moves the proofs of an earlier full run (verify-restart.sh) aside while tests run, so a killed run leaves none. Returns
// settle(valid), which puts the same files back after a run in which everything passed, and only when the state `file` holds
// no entry of any run.
// Decision: a run that starts removes what another run holds aside, so two runs that overlap always cost the proof. The
// other run can be killed at any time, before or after this one ends, and nothing would say so to the one that puts it back.
// A run that failed removes every earlier proof. A proof that verify.sh wrote after this run began stays.
export function setProofsAside({ directory, root, file }) {
    const began = Date.now();
    const threads = path.join(root, "runtime/log/current/threads");
    const builders = fs.existsSync(threads) ? fs.readdirSync(threads).filter((name) => name.endsWith(".builder")) : [];
    const attempts = builders.map((name) => path.join(threads, name, "current")).filter((dir) => fs.existsSync(dir));
    const proofs = attempts.map((dir) => path.join(fs.realpathSync(dir), PROOF));
    const own = (proof) => proof + ".aside-" + process.pid;
    const held = (proof) => fs.readdirSync(path.dirname(proof)).filter((name) => name.startsWith(PROOF + ".aside-"));
    const remove = (proof, names) => names.forEach((name) => fs.rmSync(path.join(path.dirname(proof), name), { force: true }));
    alone(directory, () => {
        for (const proof of proofs) {
            remove(proof, held(proof));
            if (fs.lstatSync(proof, { throwIfNoEntry: false })) fs.renameSync(proof, own(proof));
        }
    });
    return (valid) =>
        alone(directory, () => {
            const { unresolved, corrupt } = readState(file);
            const isSettled = valid && !corrupt && unresolved.length === 0;
            for (const proof of proofs) {
                const now = fs.lstatSync(proof, { throwIfNoEntry: false });
                if (!valid) remove(proof, [...held(proof), ...(now && now.mtimeMs < began ? [PROOF] : [])]);
                else if (isSettled && fs.existsSync(own(proof)) && !now) fs.renameSync(own(proof), proof);
                else fs.rmSync(own(proof), { force: true });
            }
        });
}
