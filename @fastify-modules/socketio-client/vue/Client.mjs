// @DOC Vue socket.io client with connection management
/* global window */

import { io } from "socket.io-client";
import { reactive } from "vue";
import { watchSocketBuild } from "@/boilerplate/buildWatch.mjs";
import { disconnectKind, lostConnectionHandler, reconnectionHandler } from "./lostConnectionHandler.mjs";
import { socketOptions as options, socketOrigin } from "./socketOrigin.mjs";
import logo from "./logo.svg?raw";

function sleep(ms) {
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
}

let socket;

const socketState = reactive({
    isConnected: false,
    sid: null,
    options,
});

const onSocketHandlers = [];
export function onSocket(fn) {
    onSocketHandlers.push(fn);
}

export function initConnection(initApp) {
    const origin = socketOrigin();
    socket = origin ? io(origin, options) : io(options);
    const checkBuild = watchSocketBuild(socket);

    const stage = {};
    const authentication = {};
    let socketInstalled = false;
    let sessionEnded = false;

 	// debugging helper 
	//socket.onAny((event, ...args) => console.log(event, args))
  
    socket.on("authentication", (o) => {
        Object.assign(authentication, o);
    });

    // The server sends this before it cuts the socket of a revoked session (@fastify-modules/socketio, module.md).
    socket.on("session-ended", () => {
        sessionEnded = true;
    });

    socket.on("init-complete", async (info) => {
        if (checkBuild(info?.builds)) return;
        sessionEnded = false;
        socketState.isConnected = true;
        socketState.sid = socket.id;
        reconnectionHandler.call(this || { logo });
        // onSocket installers register listeners on the PERSISTENT socket (socket.io reuses the
        // same Socket across automatic reconnects), so they must run exactly ONCE. Re-running them
        // on every init-complete stacks duplicate ₵/£/₤ listeners, so after N reconnects one server
        // event invokes each handler N times. Issue 0710#003 — socket-lifetime init, run once.
        if (!socketInstalled) {
            socketInstalled = true;
            for (const f of onSocketHandlers) f(socket);
        }
        Object.assign(stage, await initApp({ socket }));
    });

    socket.on("disconnect", async (reason) => {
        const kind = disconnectKind({ sessionEnded, authentication });
        if (kind === "not-authenticated") reason = "not authenticated";
        if (kind === "session-ended") reason = "session ended";
        console.log("disconnected: ", reason);
        socketState.isConnected = false;
        socketState.sid = null;
        if (stage.app) stage.app.unmount();
        await sleep(1000);
        lostConnectionHandler.call(this || { logo }, reason, kind);
    });

    socket.on("redirect", (to) => {
        return (window.location.href = to);
    });
}

// import { Client } from "@/socketio-client/Client.mjs";
export function Client() {
    return {
        Socket: () => socket,
        socket,
        socketState,
    };
}

// import { Socket } from "@/socketio-client/Client.mjs";
// const { $socket } = Socket({ module: "#!ß module #!", source: "#!ß source #!" });

export function Socket({ module, source } = {}) {
    const connection = async () => {
        while (!socket.connected) {
            await new Promise((resolve) => {
                setTimeout(resolve, 100);
            });
        }
    };

    if (!module || !source) {
        console.error("Socket() must be called with module and source parameters");
        console.trace();
    }
    const $socket = {
        channel: () => ({ module, source }),
        on: (event, ...a) => {
            socket.on(module + ":" + source + ":" + event, ...a);
        },
        emit: async (event, ...a) => {
            if (!socket.connected) await connection();
            try {
                socket.emit(module + ":" + source + ":" + event, ...a);
            } catch (e) {
                console.error(e);
                console.trace();
            }
        },
        off: (event, ...a) => {
            socket.off(module + ":" + source + ":" + event, ...a);
        },
    };
    return {
        $socket,
        socket,
        socketState,
        connection,
    };
}
