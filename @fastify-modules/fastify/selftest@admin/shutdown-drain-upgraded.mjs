// @DOC Measures what holds the HTTP drain of a server thread's shutdown: no connection, an idle upgraded connection, an HTTP response in flight (connection closed or kept alive afterwards) and a channel-like operation in flight on an upgraded connection. Each case is a private loopback server on the real coordinator, timing constants and fastify shutdown hooks. The verdict and the times are the PASS note; what is asserted is that admitted HTTP and channel-like work keeps its budget and is answered.
import assert from "node:assert/strict";
import http from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import Fastify from "fastify";
import stopAdmission from "../hooks@servers/shutdownAdmission.fastify.mjs";
import drainConnections from "../hooks@servers/shutdownDrain.fastify.mjs";

const { createShutdownCoordinator, TIMING } = ß.SHUTDOWN;
const DRAIN_MS = TIMING.budgetMs - TIMING.closeReserveMs;
// How long admitted work runs after leaving: well inside the drain budget, far above scheduling noise.
const WORK_MS = Math.round((DRAIN_MS * 2) / 3);
const STEP_MS = 5000;

async function within(promise, what) {
    const timeout = new AbortController();
    const late = delay(STEP_MS, undefined, { signal: timeout.signal }).then(() => assert.fail(what + " did not happen within " + STEP_MS + " ms"));
    late.catch(() => {});
    try {
        return await Promise.race([promise, late]);
    } finally {
        timeout.abort();
    }
}

// Upgrades one connection and leaves it open; work() asks the server for the held operation on it.
async function connect(port) {
    const socket = await new Promise((resolve, reject) => {
        const request = http.get({ host: "127.0.0.1", port, agent: false, headers: { connection: "Upgrade", upgrade: "selftest" } });
        request.on("upgrade", (response, upgraded) => resolve(upgraded));
        request.on("response", (response) => reject(new Error("the upgrade was answered with " + response.statusCode)));
        request.on("error", reject);
    });
    const answer = Promise.withResolvers();
    const lost = Promise.withResolvers();
    socket.on("error", () => {});
    socket.on("data", (data) => answer.resolve(String(data)));
    socket.on("close", () => lost.resolve(performance.now()));
    return { answer: answer.promise, lost: lost.promise, work: () => socket.write("work") };
}

function get(port, agent) {
    return new Promise((resolve, reject) => {
        const request = http.get({ host: "127.0.0.1", port, path: "/work", agent }, (response) => {
            let body = "";
            response.on("data", (chunk) => (body += chunk));
            response.on("end", () => resolve({ status: response.statusCode, body }));
            response.on("error", reject);
        });
        request.on("error", reject);
    });
}

// One case: `upgraded` opens an upgraded connection, `work` ("http", "http-keep", "channel") admits one operation that ends WORK_MS after leaving.
async function measure({ upgraded = false, work = null }) {
    const app = Fastify();
    // Decision: a bare upgrade, and stand-ins for socketio's drain and close handlers. The socketio module depends on this
    // one, so naming it here (ß.io included) closes a cycle (namespace-scan/service-factory-acyclic). For the HTTP server an
    // upgraded socket is the same whoever took it over. The real gate's contract is socketio/shutdown-gate.
    const agent = new http.Agent({ keepAlive: work === "http-keep" });
    const open = new Set();
    const upgrades = new Set();
    let inflight = 0;
    let releaseTimer = null;
    const admitted = Promise.withResolvers();
    const held = Promise.withResolvers();
    app.server.on("connection", (socket) => {
        open.add(socket);
        socket.once("close", () => open.delete(socket));
    });
    app.server.on("upgrade", (request, socket) => {
        upgrades.add(socket);
        socket.on("error", () => {});
        socket.on("data", async () => {
            inflight++;
            admitted.resolve();
            await held.promise;
            inflight--;
            socket.write("done");
        });
        socket.write("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: selftest\r\n\r\n");
    });
    app.get("/work", async () => {
        admitted.resolve();
        await held.promise;
        return "done";
    });
    try {
        await app.listen({ port: 0, host: "127.0.0.1" });
        const { port } = app.server.address();
        const client = upgraded ? await within(connect(port), "the upgrade") : null;
        let answer = null;
        if (work === "channel") {
            client.work();
            answer = client.answer;
        } else if (work) answer = get(port, agent);
        answer?.catch(() => {});
        if (work) await within(admitted.promise, "admission of the " + work + " work");
        // What is open when leaving starts is the case's whole difference from the others.
        assert.deepEqual({ open: open.size, upgrades: upgrades.size }, { open: upgraded || work ? 1 : 0, upgrades: upgraded ? 1 : 0 }, "connections open at leaving");

        const times = {};
        const started = performance.now();
        const at = (moment = performance.now()) => Math.round(moment - started);
        const coordinator = createShutdownCoordinator({ exit: () => (times.exit = at()) });
        coordinator.register("admission", "fastify", () => stopAdmission.call({ fastify: app }));
        coordinator.register("drain", "fastify", async (phase) => {
            const result = await drainConnections.call({ fastify: app }, phase);
            Object.assign(times, { http: at(), cut: result.pending.length > 0 });
            return result;
        });
        coordinator.register("drain", "channel", async ({ remainingMs }) => {
            while (inflight > 0 && remainingMs() > 0) await delay(25);
            times.channel = at();
        });
        coordinator.register("close", "channel", () => upgrades.forEach((socket) => socket.destroy()));
        if (work) releaseTimer = setTimeout(() => held.resolve(), WORK_MS);
        await coordinator.request(0, "selftest");
        if (answer) times.answer = await within(answer, "the answer of the " + work + " work");
        if (client) times.lost = at(await within(client.lost, "the disconnect of the upgraded connection"));
        return times;
    } finally {
        clearTimeout(releaseTimer);
        held.resolve();
        agent.destroy();
        for (const socket of open) socket.destroy();
        if (app.server.listening) app.server.close();
    }
}

const CASES = {
    none: {},
    idle: { upgraded: true },
    http: { work: "http" },
    "http-keep": { work: "http-keep" },
    channel: { upgraded: true, work: "channel" },
};
const atDeadline = ({ cut, http: ms }) => cut && ms >= 0.9 * DRAIN_MS;
const atOnce = ({ cut, http: ms }) => !cut && ms < 0.25 * DRAIN_MS;

function verdict({ none, idle }) {
    if (!atOnce(none)) return "not established";
    if (atDeadline(idle)) return "reproduced";
    return atOnce(idle) ? "ruled out" : "not established";
}

export default async function shutdownDrainUpgraded() {
    const settled = await Promise.allSettled(Object.values(CASES).map(measure));
    const failed = settled.filter((result) => result.status === "rejected").map((result) => result.reason);
    if (failed.length > 0) throw failed.length === 1 ? failed[0] : new AggregateError(failed, failed.map((error) => error.message).join("; "));
    const results = Object.fromEntries(Object.keys(CASES).map((name, i) => [name, settled[i].value]));

    for (const name of ["http", "http-keep"]) {
        assert.deepEqual(results[name].answer, { status: 200, body: "done" }, name + ": the admitted response was delivered");
        assert.ok(results[name].http >= WORK_MS - 50, name + ": the drain waited for the admitted response (" + results[name].http + " ms)");
    }
    assert.equal(results.channel.answer, "done", "the admitted operation was answered on its own upgraded connection");
    assert.ok(results.channel.channel >= WORK_MS - 50, "the drain waited for the admitted operation (" + results.channel.channel + " ms)");

    const figures = Object.entries(results).map(
        ([name, t]) => name + " http " + t.http + (t.cut ? " cut" : "") + ", channel " + t.channel + (t.lost === undefined ? "" : ", lost " + t.lost) + ", exit " + t.exit,
    );
    return ß.selftest.note("idle upgrade holds the drain: " + verdict(results) + "; ms after leaving (drain ends " + DRAIN_MS + ", work " + WORK_MS + "): " + figures.join("; "));
}
