// @DOC The files of the selftest resource snapshots: captures the snapshot of one instance from its tree and a format evidence file, and reads a snapshot file for the planner without taking a failed read for no change.
import fs from "node:fs";
import { parseFormats } from "./format-evidence.mjs";
import { buildResourceSnapshot, documentResource, RESOURCES_SCHEMA } from "./selftest-resources.mjs";

// The value in a saved CLI reply (@system-modules/cli/run/command.mjs): the text before its closing line. Only the closing line
// of a success is taken off, so a failure banner or any other text after the value stays and the caller's parser refuses it.
// eslint-disable-next-line no-control-regex
const DONE = /\n(?:\x1b\[92m)?\.\.\. DONE(?:\x1b\[0m)?\n?$/;
export const replyValue = (text) => text.replace(DONE, "");

// The row of one collection as format-evidence.mjs collectLive() writes it.
const SOURCES = ["contextual", "unknown", "program", "seeded", "stored"];
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isName = (value) => typeof value === "string" && value !== "";
const isRow = (row) =>
    isObject(row) &&
    isName(row.database) &&
    isName(row.collection) &&
    SOURCES.includes(row.source) &&
    isObject(row.contract) &&
    (row.indexes === null || Array.isArray(row.indexes)) &&
    (!["stored", "seeded"].includes(row.source) || isObject(row.definition)) &&
    (row.source !== "contextual" || isName(row.template));

// The snapshot of one instance for `--inspect resources`: its config/ and its seed and fixture files (`tree` is a
// snapshotTree() result), and the format evidence that a file holds. A file without evidence is a failed read.
export function captureResources({ root, tree, formatsFile }) {
    let text = null;
    try {
        text = formatsFile && replyValue(fs.readFileSync(formatsFile, "utf8"));
    } catch {
        // No text is no evidence.
    }
    const { evidence } = parseFormats(text);
    const unread = tree.warnings.length > 0 ? ["source-tree"] : [];
    if (evidence) {
        // A row that the collector cannot have written proves nothing about its collection, so it is a failed read.
        const broken = evidence.collections.filter((row) => !isRow(row)).length;
        if (broken > 0) unread.push("format-evidence (" + broken + " incomplete rows)");
        evidence.collections = evidence.collections.filter(isRow);
    }
    const fixtures = Object.fromEntries(
        Object.entries(tree.files)
            .filter(([rel]) => documentResource(rel, null) !== null)
            .map(([rel, file]) => [rel, file.sha256]),
    );
    return buildResourceSnapshot({ root, formatEvidence: evidence, fixtures, inaccessible: unread });
}

// A snapshot file of the CLI: null when no file was named. A file that cannot be read is { problem }, which the
// comparison reports with its side. The reason never quotes the parser: its message holds a part of the text.
export function readResourceSnapshot(file) {
    if (file === null) return null;
    let text;
    try {
        text = fs.readFileSync(file, "utf8");
    } catch (err) {
        return { problem: err.code === "ENOENT" ? "the file does not exist" : "the file could not be read" };
    }
    try {
        const snapshot = JSON.parse(text);
        return snapshot?.schema === RESOURCES_SCHEMA ? snapshot : { problem: "the file is not a " + RESOURCES_SCHEMA + " document" };
    } catch {
        return { problem: "the file is not JSON" };
    }
}
