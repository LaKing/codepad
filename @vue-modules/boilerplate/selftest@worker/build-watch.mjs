// @DOC Checks socket build selection, reconnects, live rebuilds and the per-tab reload guard.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { watchSocketBuild } from "../vue/buildWatch.mjs";

export const system = true;

const current = "a".repeat(64);
const next = "b".repeat(64);

function tab() {
    const saved = new Map();
    let reloads = 0;
    return {
        sessionStorage: { getItem: (key) => saved.get(key), setItem: (key, value) => saved.set(key, value), removeItem: (key) => saved.delete(key) },
        location: { reload: () => reloads++ },
        reloads: () => reloads,
    };
}

export default async function () {
    const page = tab();
    const socket = new EventEmitter();
    const connect = (id) => watchSocketBuild(socket, { LANG: "hu", BUILD_ID: id }, page);
    const check = connect(current);
    for (const builds of [undefined, {}, { en: next }, { hu: "" }, { hu: "invalid" }, { hu: current, en: next }]) assert.equal(check(builds), false);
    assert.equal(page.reloads(), 0);
    assert.equal(check({ hu: next }), true, "reconnect stops the stale app before mount");
    socket.emit("frontend-builds", { hu: next });
    assert.equal(page.reloads(), 1);
    assert.equal(connect(current)({ hu: next }), false, "the same stale response cannot loop");
    const fresh = connect(next);
    assert.equal(fresh({ hu: next }), false);
    assert.equal(page.reloads(), 1);
    assert.equal(fresh({ hu: current }), true, "a rollback also changes the bundle");
    assert.equal(page.reloads(), 2);

    const live = tab();
    const connected = new EventEmitter();
    watchSocketBuild(connected, { LANG: "hu", BUILD_ID: current }, live);
    connected.emit("frontend-builds", { hu: next });
    assert.equal(live.reloads(), 1, "an open socket receives live rebuilds");
    assert.equal(watchSocketBuild(socket, {})({ hu: next }), false, "HMR has no build to compare");
}
