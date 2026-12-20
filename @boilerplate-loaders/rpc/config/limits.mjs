// @DOC RPC / IPC operational limits — call timeout, chain-depth cap, transport ack timeout
//
// Loading: these values are ß.config.rpc.limits. The config loader is a module of the
// same `*-loaders` collection and registers after this module was scanned, so they
// arrive through its post-pass over the modules already loaded (config/module.mjs).
// protocol.mjs (callTimeoutMs) and include/zeromq.mjs (maxChainDepth, ackTimeoutMs)
// read them defensively (`ß.config?.rpc?.limits?.x || <default>`), so the defaults
// below double as the fallback; editing rpc-limits.json and restarting changes them.
//
// The framework's IPC is single-host, process-isolated, best-effort:
//   • Parent-brokered fire-and-forget events for thread:* signals.
//   • Peer-to-peer ZeroMQ Request/Reply over Unix sockets for RPC.
//
// Both transports have weak delivery semantics. The defaults below put
// hard caps on the two things that can grow unbounded:
//
//   • callTimeoutMs — application-level deadline on every RPC call. If
//     a remote handler hangs after ack'ing the request (which already
//     cleared the zmq-level send/receive timeout), the pendingCall
//     entry would otherwise persist forever. The timer always clears
//     it and targeted accessors reject with a structured RPC_TIMEOUT
//     error; aggregate fanout catches/logs the rejection and keeps its
//     best-effort merge semantics.
//
//   • maxChainDepth — ZeroMQ Request sockets serialize calls per
//     target through a promise chain. Without a cap, one slow/dead
//     peer creates head-of-line blocking and the chain grows
//     unbounded as new calls queue behind it. The cap rejects new
//     enqueues with a structured transport failure for targeted calls.
//
// Both caps are intentionally generous. They exist to prevent
// catastrophic state retention, not to fine-tune happy-path latency.
//
// For load-bearing durable work (worker consistency updates after
// document save / remove), see the deferred outbox follow-up — the
// right answer is a durable broker, not tightening these limits.

export default function () {
    return {
        file: "rpc-limits.json",
        defaults: {
            // Application-level timeout on every RPC call. 30s is well
            // above any legitimate framework call latency; if you hit
            // this, the remote handler is hung.
            callTimeoutMs: 30 * 1000,

            // Max simultaneous pending sends per target before new sends
            // are rejected. 100 is generous for normal traffic — typical
            // steady-state depth is 0–2. A persistently high depth on
            // one target indicates either that target is too slow or
            // that someone is fanning out unbounded RPC work without
            // backoff.
            maxChainDepth: 100,

            // How long a sender waits for the receiver's TRANSPORT ack after
            // a successful send. The receiver acks on receipt, before any
            // handler work, so this measures only event-loop latency. 1 s
            // failed under devstage's 6-CPU cgroup throttling during full
            // suites: the payload WAS delivered, but the late ack made the
            // sender reset its socket and report the reply as dropped. A
            // dead peer costs up to this long per queued send (the chain
            // cap is unchanged); the verifier still fails on any drop.
            ackTimeoutMs: 5 * 1000,
        },
    };
}
