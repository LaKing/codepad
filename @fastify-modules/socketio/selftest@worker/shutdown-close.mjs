// @DOC Selftest: at shutdown a browser page gets Socket.IO's DISCONNECT packet, while a plain client and a socket that is still authenticating only lose their transport, so the Fox app keeps its device setup over a restart.
import assert from "node:assert/strict";
import http from "node:http";
import { Server } from "socket.io";
import { closeForShutdown } from "../include/closeForShutdown.mjs";

// A real Socket.IO server on a free loopback port, with raw WebSocket clients, because the packets are what counts.
// Engine.IO 4: "0" opens, "40" connects the namespace, "41" is the DISCONNECT.
const DISCONNECT = "41";

export default async function () {
    const server = http.createServer();
    const io = new Server(server);
    const sockets = [];
    const client = async (port, page) => {
        const packets = [];
        const ws = new WebSocket("ws://127.0.0.1:" + port + "/socket.io/?EIO=4&transport=websocket");
        sockets.push(ws);
        const closed = new Promise((resolve) => (ws.onclose = resolve));
        const connected = new Promise((resolve, reject) => {
            ws.onerror = () => reject(new Error("the client cannot connect"));
            ws.onmessage = ({ data }) => {
                packets.push(data);
                if (data[0] === "0") ws.send("40");
                if (data.startsWith("40")) resolve(JSON.parse(data.slice(2)).sid);
            };
        });
        const sid = await connected;
        if (page !== undefined) io.sockets.sockets.get(sid).data.page = page;
        return { packets, closed };
    };
    try {
        await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
        const { port } = server.address();
        const clients = { page: await client(port, true), device: await client(port, false), authenticating: await client(port) };

        closeForShutdown(io);
        await Promise.all(Object.values(clients).map(({ closed }) => closed));

        const told = Object.fromEntries(Object.entries(clients).map(([name, { packets }]) => [name, packets.includes(DISCONNECT)]));
        assert.deepEqual(told, { page: true, device: false, authenticating: false }, "who is told that the server ended the connection on purpose");
    } finally {
        for (const ws of sockets) ws.close();
        io.close();
        server.closeAllConnections();
    }
}
