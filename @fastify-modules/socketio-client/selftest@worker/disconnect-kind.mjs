// @DOC Only the server's session-ended signal selects the signed-out panel; a genuine drop keeps the connection-lost overlay, a refused admission its own panel, and a reconnect removes whichever shows.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { disconnectKind, lostConnectionHandler, reconnectionHandler } from "../vue/lostConnectionHandler.mjs";

// A document that knows the panels by the ids in its body's HTML.
function stubDocument() {
    const body = { innerHTML: "" };
    const getElementById = (id) => {
        if (!body.innerHTML.includes('<div id="' + id + '"')) return null;
        return {
            remove() {
                body.innerHTML = "";
            },
        };
    };
    return { body, getElementById };
}

function isolated() {
    const signedIn = { "thread-access": true };
    assert.equal(disconnectKind({ sessionEnded: true, authentication: signedIn }), "session-ended");
    assert.equal(disconnectKind({ sessionEnded: true, authentication: {} }), "session-ended", "a stale session refused at admission");
    assert.equal(disconnectKind({ sessionEnded: false, authentication: signedIn }), "connection-lost", "a drop, a restart or a kick");
    assert.equal(disconnectKind({ sessionEnded: false, authentication: { "thread-access": false } }), "not-authenticated");

    const shown = (kind) => {
        globalThis.document = stubDocument();
        lostConnectionHandler.call({ logo: "" }, "io server disconnect", kind);
        return globalThis.document.body.innerHTML;
    };
    const ended = shown("session-ended");
    assert.match(ended, /id="session-ended"/);
    assert.match(ended, /You are signed out/);
    assert.match(ended, /Kijelentkeztél/);
    assert.match(ended, /onclick="location\.reload\(\)"/);
    assert.doesNotMatch(ended, /connection-lost|Connection lost|Disconnected/, "a logout never shows the network overlay");

    lostConnectionHandler.call({ logo: "" }, "transport close", "connection-lost");
    assert.equal(globalThis.document.body.innerHTML, ended, "a second disconnect adds no second panel");
    reconnectionHandler();
    assert.equal(globalThis.document.body.innerHTML, "", "a reconnect removes the signed-out panel");

    const lost = shown("connection-lost");
    assert.match(lost, /<div id="connection-lost">/);
    assert.match(lost, /Disconnected\. Socket io server disconnect/);
    assert.doesNotMatch(lost, /signed out/);
    reconnectionHandler();
    assert.equal(globalThis.document.body.innerHTML, "", "a reconnect removes the overlay");

    const refused = shown("not-authenticated");
    assert.match(refused, /id="connection-lost"/);
    assert.match(refused, /Not signed in/);
}

// The panels write to a global document, so the test runs in a process of its own.
export default async function () {
    execFileSync(process.execPath, [fileURLToPath(import.meta.url), "--isolated"], { timeout: 5000, stdio: "pipe" });
}
if (process.argv.includes("--isolated")) isolated();
