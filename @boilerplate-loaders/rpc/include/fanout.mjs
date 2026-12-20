// @DOC The aggregate rpc fanout (`rpc.method()` with no thread): best-effort across every matching thread, and how a rejected target is reported.
/* global ß */

// A rejected target is red by default: verify.sh's and ready.sh's CRASH_PATTERN matches "rpc fanout: target … rejected"
// and fails the run on it. The one exception is a direct timeout of a call the receiver acknowledged while it was not
// ready (protocol.mjs: the ack's `ready` flag, carried on the rejection as `ackedReady`): the call is queued behind that
// thread's ready gate and runs when it opens, so a red line would report a fault that is not there. Everything else
// stays red: an unacked timeout, a transport failure, a full chain, an exited target, a timeout on a receiver that was
// ready at admission (a hung handler), and an RPC_TIMEOUT a handler propagated from its own nested call.
// The decision is tied to the aggregate's own call, never to fields a nested error can carry: `origin` is "remote" only
// for the promise the aggregate got from that target's remote runner. A local handler's error leaves the local runner
// unchanged (runners.mjs localRunner rethrows it), so a nested call's RPC_TIMEOUT acked not-ready, propagated by a local
// handler, has origin "local" and stays red. A remote handler's error crosses the wire as code/message/stack only
// (protocol.mjs serializeError) and comes back with `rpc.remote` set and no `ackedReady`, so on a remote target the flag
// can only be that call's own (protocol.mjs rpcSend timeout); `rpc.target` must also name the fanned target.
export function fanoutVerdict(reason, origin, target) {
    if (origin !== "remote" || reason?.code !== "RPC_TIMEOUT" || reason?.rpc?.remote) return "error";
    return reason?.rpc?.ackedReady === false && reason?.rpc?.target === target ? "notice" : "error";
}

// `targets` holds the local thread first (when `aggregateLocal`), then every remote. Task and manual threads are
// excluded by the caller's filter, local and remote alike: a task exits, so a fanout after that point would only
// produce guaranteed rejection noise, and an aggregate invoked FROM a task must not include its own transient handler.
export function aggregateFanout({ context, threadToFile, localFile, aggregateLocal, getLocalRunner, getRemoteRunner }) {
    const fanned = (thread) => ß.thread(thread)?.lifecycle !== "task" && ß.thread(thread)?.lifecycle !== "manual";
    return async (...args) => {
        const r = {};
        const promises = [];
        const targets = [];
        const origins = [];
        if (aggregateLocal) {
            targets.push(ß.THREAD);
            origins.push("local");
            promises.push((await getLocalRunner(localFile))(...args));
        }
        for (const remote of [...threadToFile.keys()].filter((i) => i !== ß.THREAD && fanned(i))) {
            targets.push(remote);
            origins.push("remote");
            promises.push(getRemoteRunner(threadToFile.get(remote), remote)(...args));
        }
        const results = await Promise.allSettled(promises);
        for (let i = 0; i < results.length; i++) {
            const result = results[i];
            if (result.status === "fulfilled") {
                if (result.value) Object.assign(r, result.value);
                continue;
            }
            const reason = result.reason;
            if (fanoutVerdict(reason, origins[i], targets[i]) === "notice") {
                // The wording must never match CRASH_PATTERN: no "rejected", "crashed", "giving up" or "FATAL".
                const after = reason.rpc?.elapsedMs ? " after " + reason.rpc.elapsedMs + "ms" : "";
                context.ntc("rpc fanout: target " + targets[i] + " was not ready when it admitted the call (queued behind its ready gate); the wait timed out" + after + " — the call runs when that thread's ready gate opens");
                continue;
            }
            // RED, not yellow: fd 2 is never diverted to a selftest sink, so the line stays in front of the scanner
            // wherever it is raised (the same reason as core/child-process-ipc.mjs's crash notice).
            context.err("rpc fanout: target " + targets[i] + " rejected:", reason?.message || String(reason));
        }
        return r;
    };
}
