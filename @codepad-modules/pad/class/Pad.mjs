// @DOC Server-side collaborative editing class using CodeMirror's collab protocol
// Manages document state, version tracking, and update rebasing for real-time multi-user editing
// Uses diff-match-patch for external content changes (setContent)

import { ChangeSet, Text } from "@codemirror/state";
import { rebaseUpdates } from "@codemirror/collab";
import { diff_match_patch, DIFF_INSERT, DIFF_DELETE, DIFF_EQUAL } from "diff-match-patch";

// Hard ceiling on the retained append-only update log. The materialized document lives in #doc;
// this only bounds the collab history so a client cannot loop pushUpdates to exhaust memory.
// (audit 2026-07-02 #015)
const MAX_UPDATES = 500000;

export class Pad {
    #updates;
    #doc;
    #realpath;

    constructor(realpath, content = "") {
        this.#updates = [];
        this.#doc = Text.of(content.split("\n"));
        this.#realpath = realpath;
    }

    getContent() {
        return this.#doc.toString();
    }
  
    getVersion() {
        const version = this.#updates.length;
        return { version };
    }
  
    getDocument() {
        const version = this.#updates.length;
        const doc = this.#doc.toString();
        return { version, doc };
    }

    pullUpdates({ version }) {
        if (version < this.#updates.length) {
            const updates = this.#updates.slice(version).map((update) => ({
                clientID: update.clientID,
                changes: update.changes.toJSON(),
                effects: update.effects ? update.effects.map((e) => e.toJSON()) : undefined,
            }));
            return { updates };
        }
        return { updates: [] };
    }

    pushUpdates({ version, updates }) {
        // Reject once the retained history hits the ceiling instead of appending unbounded. This
        // caps memory rather than trimming: trimming would need a #base version offset + a client
        // resync, a collab wire-contract change the stock @codemirror/collab client here does not
        // support (no resync handler) — full compaction is deferred. (audit 2026-07-02 #015)
        if (this.#updates.length >= MAX_UPDATES) {
            return { success: false, error: "pad history limit reached" };
        }
        try {
            if (version !== this.#updates.length) {
                const updateObjects = updates.map((update) => ({
                    changes: ChangeSet.fromJSON(update.changes),
                    clientID: update.clientID,
                    effects: update.effects, // We keep effects as is, as rebaseUpdates will handle them
                }));

                const baseUpdates = this.#updates.slice(version).map((update) => ({
                    changes: update.changes,
                    clientID: update.clientID,
                }));

                updates = rebaseUpdates(updateObjects, baseUpdates);
            }

            updates.forEach((update) => {
                const changes = update.changes instanceof ChangeSet ? update.changes : ChangeSet.fromJSON(update.changes);
                this.#updates.push({
                    changes,
                    clientID: update.clientID,
                    effects: update.effects,
                });
                this.#doc = changes.apply(this.#doc);
            });

            return { success: true };
        } catch (error) {
            đ(error);
            return { success: false, error: error.message };
        }
    }

    clear() {
        const version = this.#updates.length;
        if (this.#doc.length > 0) {
            const changes = ChangeSet.of([{ from: 0, to: this.#doc.length }], 0, 0);
            const updates = [{ clientID: "server", changes, effects: undefined }];
            this.pushUpdates({ version, updates });
        }
    }

    setContent(newContent) {
        const currentContent = this.#doc.toString();
        if (currentContent === newContent) return;

        const dmp = new diff_match_patch();
        const diffs = dmp.diff_main(currentContent, newContent);
        dmp.diff_cleanupSemantic(diffs);

        if (diffs.length === 0) return;

        let changes = [];
        let pos = 0;

        for (let [op, text] of diffs) {
            if (op === DIFF_DELETE) {
                let end = pos + text.length;
                changes.push({ from: pos, to: end });
                pos += text.length;
            } else if (op === DIFF_INSERT) {
                changes.push({ from: pos, to: pos, insert: text });
            } else if (op === DIFF_EQUAL) {
                pos += text.length;
            }
        }

        const changeSet = ChangeSet.of(changes, this.#doc.length);

        const version = this.#updates.length;
        const updates = [{ clientID: "server", changes: changeSet, effects: undefined }];
        this.pushUpdates({ version, updates });
    }

    realpath() {
        return this.#realpath;
    }
}
