// @DOC Defer inbound handler work until the transport receive loop can acknowledge admission.
export async function afterReceiveTurn(run, acknowledged) {
    await acknowledged;
    await new Promise((resolve) => setImmediate(resolve));
    return await run();
}

// One inbound call's link on protocol.mjs's per-peer chain, with the phase marks of callTiming.mjs: `dequeued` when
// the chain reaches it (its predecessors settled), `entered` once the ack is sent and one loop turn has passed. The
// ready gate and `started` stay in protocol.mjs executeCall. The marks are synchronous and cannot throw, so the link
// runs exactly as afterReceiveTurn(run, acknowledged) would.
export function inboundTurn(tracker, entry, run, acknowledged) {
    tracker.dequeued(entry);
    return afterReceiveTurn(() => {
        tracker.entered(entry);
        return run();
    }, acknowledged);
}

export function replyFailureCode(ack) {
    return ack?.ok === false ? ack.error?.code || "RPC_TRANSPORT_FAILED" : null;
}
