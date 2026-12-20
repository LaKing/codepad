// @DOC The socket.io application-operation gate for shutdown (audit 204): once the process is leaving, an existing client's channel operation is REFUSED (an error frame plus a callback error) instead of started; operations already admitted are counted and the drain phase waits for them before their dependencies close. `wrapSocketHandler` is the ONE per-event wrapper the handler registry installs, so a fixture socket can drive exactly the production path.
export function createShutdownGate({ state = () => "running" } = {}) {
    let inflight = 0;
    const gate = {
        admit: () => state() === "running",
        enter: () => { inflight++; },
        leave: () => { inflight = Math.max(0, inflight - 1); },
        inflight: () => inflight,
        async drain(remainingMs) {
            const deadline = Date.now() + Math.max(0, remainingMs);
            // Each poll is capped at the deadline: the shutdown coordinator's handler budget is not overrun.
            while (Date.now() < deadline && inflight > 0) await new Promise((r) => setTimeout(r, Math.max(1, Math.min(25, deadline - Date.now()))));
            return { inflight };
        },
    };
    return gate;
}

export const SHUTTING_DOWN = "SERVER_SHUTTING_DOWN";

// The production listener for one channel function: refusal while leaving,
// in-flight accounting, the error frame contract of the handler registry.
export function wrapSocketHandler({ socket, fun, identifier, gate, isFunction, isObject, onError, translate }) {
    return async (...args) => {
        socket.data.eventcount++;
        let callback;
        if (isFunction(args[args.length - 1])) callback = args.pop();
        if (!gate.admit()) {
            const message = translate("##&en The server is shutting down; please retry in a moment. ##&hu A kiszolgáló leáll; kérjük, próbálja újra egy pillanat múlva. ##");
            socket.emit("error", message + " " + identifier);
            if (callback) callback({ error: SHUTTING_DOWN, message });
            return;
        }
        gate.enter();
        let result;
        try {
            result = await fun(...args);
        } catch (err) {
            onError(err, args);
            return;
        } finally {
            gate.leave();
        }
        if (!callback) return;
        if (!isObject(result)) return callback(result);
        callback(result);
    };
}
