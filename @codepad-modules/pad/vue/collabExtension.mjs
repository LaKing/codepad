// @DOC CodeMirror collab extension for real-time collaborative editing via Socket.IO
// Implements push/pull update queues with socket events for document synchronization
/* global alert */
import { ViewPlugin } from "@codemirror/view";
import { collab, sendableUpdates, receiveUpdates, getSyncedVersion } from "@codemirror/collab";
import { ChangeSet, StateEffect } from "@codemirror/state";

export function peerExtension({ pad, version, $socket }) {
    const plugin = ViewPlugin.fromClass(
        class {
            constructor(view) {
                this.pushing = false;
                this.pulling = false;
                this.pushQueue = [];
                this.pullQueue = [];

                this.view = view;
                this.pullHandler = this.pull.bind(this);
                this.deletionHandler = this.pull.bind(this);

                $socket.on("pullUpdate", this.pullHandler);
                $socket.on("deletedFile", this.deletionHandler);
            }

            update(update) {
                if (update.docChanged) this.push();
            }

            async push() {
                const f = async () => {
                    this.pushing = true;
                    try {
                        const updates = sendableUpdates(this.view.state);
                        const version = getSyncedVersion(this.view.state);
                        if (!updates.length) {
                            this.pushing = false;
                            return;
                        }
                        const serializedUpdates = updates.map((update) => ({
                            clientID: update.clientID,
                            changes: update.changes.toJSON(),
                            effects: update.effects ? update.effects.map((e) => e.toJSON()) : undefined,
                        }));

                        const result = await new Promise((resolve) => {
                            $socket.emit("pushUpdates", { pad, version, updates: serializedUpdates }, resolve);
                        });
                      
                        if (result.err) alert(result.err);
                    } catch (error) {
                        console.error("Error in push:", error);
                    }
                    this.pushing = false;
                };
                this.pushQueue.push(f);
                if (this.pushing) return;
                while (this.pushQueue.length > 0) {
                    const fx = this.pushQueue.shift();
                    this.pushQueue = [];
                    await fx();
                }
            }

            async pull() {
                const f = async () => {
                    this.pulling = true;
                    try {
                        const version = getSyncedVersion(this.view.state);

                        const result = await new Promise((resolve) => {
                            $socket.emit("pullUpdates", { pad, version }, resolve);
                        });

                        if (result.err) alert(result.err);

                        if (!result.updates) {
                            this.pulling = false;
                            return;
                        }

                        const convertedUpdates = result.updates.map((u) => ({
                            changes: ChangeSet.fromJSON(u.changes),
                            effects: u.effects ? u.effects.map((e) => StateEffect.fromJSON(e)) : undefined,
                            clientID: u.clientID,
                        }));

                        const tr = receiveUpdates(this.view.state, convertedUpdates);
                        this.view.dispatch(tr);
                    } catch (err) {
                        console.error("ERROR in pull:", err);
                    }
                    this.pulling = false;
                };
              
                this.pullQueue.push(f);
                if (this.pulling) return;
              
                while (this.pullQueue.length > 0) {
                    const fx = this.pullQueue.shift();
                    this.pullQueue = [];
                    await fx();
                }
            }

            destroy() {
                $socket.off("pullUpdate", this.pullHandler);
                $socket.off("deletedFile", this.deletionHandler);
            }
        },
    );
    return [collab({ startVersion: version }), plugin];
}
