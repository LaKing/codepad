// @DOC Regression: the changelog directory reads newest first — date folders descending; within a day pending entries, then versions descending (entries of a version folder by stamp); files verbatim.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { compareVersionsDescending, listChangelogFiles, readChangelog } from "../include/changelogText.mjs";

export default async function () {
    const temporary = path.join(ß.CWD, "runtime", "temporary");
    await fs.mkdir(temporary, { recursive: true });
    const root = await fs.mkdtemp(path.join(temporary, "changelog-text-"));
    const directory = path.join(root, "changelog");
    const write = async (date, name, text) => {
        const file = path.join(directory, date, name + ".txt");
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, text);
    };
    try {
        assert.equal(await readChangelog(directory), "", "a missing directory reads as empty");
        await write("2026-11-06", "0.4.350", "2026-11-06 22:12 CET — older entry\n  body\n\n");
        await write("2026-11-07", "0.4.352", "2026-11-07 02:30 CET — newest entry\n\n2026-11-07 01:15 CET — second entry\n");
        await write("2026-11-07", "0.4.351", "2026-11-07 00:10 CET — third entry\n");
        await write("2026-11-07", "0.4.351-2", "2026-11-07 00:20 CET — an application's composed version\n");
        await fs.writeFile(path.join(directory, "README.md"), "not an entry");
        await fs.mkdir(path.join(directory, "archive"));
        // One file per change since 2026-11-10: pending in the date folder, then stamped under <version>/ by git_commit.
        await write("2026-11-10", "20261110T091500Z-a1b2c3-pending", "2026-11-10 09:15 UTC — pending entry\n");
        await write("2026-11-10", "0.4.370/20261110T080000Z-0f0f0f", "2026-11-10 08:00 UTC — stamped, later\n");
        await write("2026-11-10", "0.4.370/20261110T070000Z-e1e1e1-fix", "2026-11-10 07:00 UTC — stamped, earlier\n");
        await write("2026-11-10", "0.4.369", "2026-11-10 06:00 CET — a legacy file of the same day\n");
        const files = await listChangelogFiles(directory);
        assert.deepEqual(
            files.map((f) => `${f.date}/${f.version}`),
            [
                "2026-11-10/null",
                "2026-11-10/0.4.370",
                "2026-11-10/0.4.370",
                "2026-11-10/0.4.369",
                "2026-11-07/0.4.352",
                "2026-11-07/0.4.351-2",
                "2026-11-07/0.4.351",
                "2026-11-06/0.4.350",
            ],
        );
        const text = await readChangelog(directory);
        assert.equal(
            text,
            [
                "2026-11-10 09:15 UTC — pending entry",
                "2026-11-10 08:00 UTC — stamped, later",
                "2026-11-10 07:00 UTC — stamped, earlier",
                "2026-11-10 06:00 CET — a legacy file of the same day",
                "2026-11-07 02:30 CET — newest entry\n\n2026-11-07 01:15 CET — second entry",
                "2026-11-07 00:20 CET — an application's composed version",
                "2026-11-07 00:10 CET — third entry",
                "2026-11-06 22:12 CET — older entry\n  body",
            ].join("\n\n") + "\n",
        );
        assert.equal(["0.4.9", "0.4.10", "0.4.10-1", "0.3.99"].sort(compareVersionsDescending).join(" "), "0.4.10-1 0.4.10 0.4.9 0.3.99");
    } finally {
        await fs.rm(root, { recursive: true, force: true });
    }
}
