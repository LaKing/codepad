// @DOC Regression tests for CODEPAD header extraction lifecycle on executable shell scripts:
// add, change, REMOVE, empty and boolean-coerced values, the structural-key guard, and the inertness
// of a failed read. The removal branch is the one no reading can settle — `Object.assign` could add
// and change a header key but never delete one, so a header line removed from a file stayed in the
// registry until a restart. It exercises the files store directly; it does NOT cover the inotify
// pipeline, the workspaces broadcast, or any client rendering.
//
// SAFE TO RUN ON A LIVE THREAD, by construction:
//   - the fixture lives under a randomly named mkdtemp directory, so no fixed name can collide with a
//     real project, workspace or path;
//   - it starts no watcher, registers no project and fires no projectLoaded;
//   - it exercises no error path that logs through đ, so verify.sh's red-log scan stays clean;
//   - the epilogue deletes ONLY the registry keys this fixture caused — the mkdtemp subtree plus the
//     ancestor entries createFile registered that were absent beforehand. It must not delete
//     "everything that appeared since a snapshot": the live inotify watcher keeps registering
//     unrelated paths while the suite runs, and dropping those would take real files out of every
//     client's tree.
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

function assert(condition, message) {
    if (!condition) throw new Error("codepad-properties: " + message);
}

// The ancestors createFile() registers for `p`, i.e. what getSubPaths() yields for it: every
// directory component from the filesystem root down, "/" itself excluded.
function ancestorsOf(p) {
    const out = [];
    let current = p;
    while (current && current !== "/" && current !== path.dirname(current)) {
        out.push(current);
        current = path.dirname(current);
    }
    return out;
}

const HEADERS = (extra = "") => `#!/bin/bash\n# CODEPAD icon: mdi-test-tube\n# CODEPAD popup: false\n${extra}echo hi\n`;

export default async function () {
    const Files = this.store.Files;
    const { entries } = await Files();

    const base = await fs.mkdtemp(path.join(os.tmpdir(), "cp-cprops-"));
    const filename = "starter.sh";
    const script = path.join(base, filename);

    // Bound the teardown BEFORE anything is registered: only ancestors that are not already in the
    // live registry are ours to remove. `/tmp` in particular may already be registered by another
    // fixture's run, and deleting it would drop a live entry.
    const ownedAncestors = ancestorsOf(base).filter((p) => !entries.has(p));
    const before = new Set(entries.keys());

    const rewrite = async (extra) => {
        await fs.writeFile(script, HEADERS(extra));
        await Files.modifyFile({ directory: base, filename });
    };

    try {
        await fs.writeFile(script, HEADERS("# CODEPAD cmd: run the fixture\n"));
        await fs.chmod(script, 0o755);
        await Files.createFile({ directory: base, filename });

        const entry = Files.get(script);
        assert(!!entry, "the fixture script was not registered");

        // Initial extraction.
        assert(entry.icon === "mdi-test-tube", `icon not parsed (got ${JSON.stringify(entry.icon)})`);
        assert(entry.popup === false, `popup not coerced to boolean false (got ${JSON.stringify(entry.popup)})`);
        assert(entry.cmd === "run the fixture", `cmd not parsed (got ${JSON.stringify(entry.cmd)})`);
        assert(entry.file === true && entry.shell === true && entry.editable === true, "structural fields missing after registration");

        // CHANGE. Also the second application of the header set to this entry — the point where a
        // non-configurable Symbol record would throw "Cannot redefine property".
        await rewrite("# CODEPAD cmd: changed text\n");
        assert(Files.get(script) === entry, "modifyFile replaced the entry object instead of updating it");
        assert(entry.cmd === "changed text", `cmd did not change (got ${JSON.stringify(entry.cmd)})`);
        assert(entry.icon === "mdi-test-tube", "an unrelated header was lost on change");

        // REMOVE — the assertion this test exists for. Fails on Object.assign.
        await rewrite("");
        assert(!("cmd" in entry), `a removed header line left a stale value (cmd = ${JSON.stringify(entry.cmd)})`);
        assert(entry.icon === "mdi-test-tube" && entry.popup === false, "the surviving headers were purged along with the removed one");
        assert(entry.file === true && entry.shell === true && entry.editable === true, "the purge deleted structural fields");

        // EMPTY value: present but blank. The toolbar menu renders filename-only for this.
        // The header must be the file's LAST line: the parser's `\s*` after the colon crosses
        // newlines, so a value-less header anywhere else takes the next non-blank line as its value
        // (pre-existing, documented in module.md — this test pins the empty case, not the quirk).
        await fs.writeFile(script, "#!/bin/bash\n# CODEPAD icon: mdi-test-tube\n# CODEPAD popup: false\necho hi\n# CODEPAD cmd:\n");
        await Files.modifyFile({ directory: base, filename });
        assert(entry.cmd === "", `an empty header value did not parse to "" (got ${JSON.stringify(entry.cmd)})`);

        // BOOLEAN-coerced value: the parser turns the exact token "true" into true, and the client's
        // display rule is value-shaped so it still shows the declared text.
        await rewrite("# CODEPAD cmd: true\n");
        assert(entry.cmd === true, `"# CODEPAD cmd: true" did not coerce to boolean true (got ${JSON.stringify(entry.cmd)})`);

        // Structural keys are neither header-writable nor purgeable. Without the guard, the first
        // rewrite would overwrite o.file and the second would DELETE it, dropping the entry out of
        // getTree entirely.
        await rewrite("# CODEPAD file: false\n# CODEPAD shell: false\n# CODEPAD editable: false\n");
        assert(entry.file === true && entry.shell === true && entry.editable === true, "a CODEPAD header overwrote a structural field");
        await rewrite("# CODEPAD cmd: back again\n");
        assert(entry.file === true && entry.shell === true && entry.editable === true, "the purge deleted a structural field a header had claimed");
        assert(entry.cmd === "back again", "cmd did not come back");

        // A FAILED READ must be inert: extractCodepadProperties returns null, and the `if (p)` guard
        // at the call site keeps the previous header set intact rather than purging it. Execute-only
        // mode keeps the file a candidate (executable .sh) while making readFile fail.
        await fs.chmod(script, 0o111);
        await Files.modifyFile({ directory: base, filename });
        assert(entry.cmd === "back again" && entry.icon === "mdi-test-tube", "an unreadable file purged the headers it could not re-read");
        await fs.chmod(script, 0o755);
        await Files.modifyFile({ directory: base, filename });
        assert(entry.readonly === undefined, "readonly survived the restored mode");
    } finally {
        // Prefix-scoped, plus the ancestors this fixture itself introduced. Nothing else.
        for (const key of Array.from(entries.keys())) if (key === base || key.startsWith(base + path.sep)) entries.delete(key);
        for (const p of ownedAncestors) entries.delete(p);
        await fs.rm(base, { recursive: true, force: true });
    }

    // "The registry is as found", not "everything new was deleted": no fixture key survives, and no
    // key that existed before the test was collaterally removed. Entries registered by the live
    // watcher during the test window are neither required to be gone nor allowed to have been deleted.
    for (const key of entries.keys()) assert(!(key === base || key.startsWith(base + path.sep)), `teardown left a fixture entry behind: ${key}`);
    for (const key of before) assert(entries.has(key), `teardown removed a pre-existing registry entry: ${key}`);
}
