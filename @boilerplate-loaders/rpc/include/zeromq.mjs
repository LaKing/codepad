// @DOC ZeroMQ socket management for inter-thread IPC
import * as zmq from "zeromq";
import * as bson from "bson";
import * as fs from "node:fs";

export const threadSenders = new Map();
export const threadReceivers = new Map();
// Every live socket, so the shutdown close phase can close them,
// and the outstanding outgoing sends per peer so replies are FLUSHED first.
const openSockets = new Set();
const outstanding = new Map();
export function outstandingSends() {
    let n = 0;
    for (const depth of outstanding.values()) n += depth;
    return n;
}
export async function closeTransports({ remainingMs = 0 } = {}) {
    const deadline = Date.now() + Math.max(0, remainingMs);
    // Capped at the deadline: the shutdown close phase's handler budget must not be overrun by a poll.
    while (Date.now() < deadline && outstandingSends() > 0) await new Promise((r) => setTimeout(r, Math.max(1, Math.min(25, deadline - Date.now()))));
    const unflushed = outstandingSends();
    for (const sock of openSockets) { try { sock.close(); } catch { /* already closed */ } }
    openSockets.clear();
    return { unflushed };
}

function transportError(code, message) {
    return { code, message };
}

// Service threads are respawned on crash (see @boilerplate/starter.mjs).
// If the previous instance died hard (SIGKILL, OOM), its bound ipc:// socket
// file persists on disk. The respawning instance will then fail to .bind()
// with EADDRINUSE and enter a crash loop until something cleans the path.
// Each thread pair has a unique socket path (`<from>-<to>.sock`), and only
// the master starts a given thread, so unlinking before bind is safe — no
// concurrent live binder can exist.
function unlinkStaleSocket(socketPath) {
    try {
        fs.unlinkSync(socketPath);
    } catch (e) {
        if (e.code !== "ENOENT") throw e;
    }
}

function init(thread) {
    // Both ends derive the path from the same rule (core/unix-sockets.mjs), so a pair relocated out of a long
    // project root still meets; the master pre-flight already refused a pair that fits nowhere. Read at call
    // time: shutdown-child's forked RPC fixture imports this file under a stub ß that supplies UNIX_SOCKETS.
    const { endpointPath, ensureSocketDirectory } = ß.UNIX_SOCKETS;
    const outgoing_endpoint = "ipc://" + endpointPath(ß.RUNTIME.processes, ß.THREAD, thread);
    const incoming_socket_path = ensureSocketDirectory(endpointPath(ß.RUNTIME.processes, thread, ß.THREAD));
    const incoming_endpoint = "ipc://" + incoming_socket_path;

    async function outgoingProcessor() {
        function createSocket() {
            const request = new zmq.Request();
            request.sendTimeout = 1000;
            // Transport-ack deadline (rpc-limits ackTimeoutMs; see config/limits.mjs).
            request.receiveTimeout = (ß.config?.rpc?.limits?.ackTimeoutMs) || 5000;
            try { request.linger = 0; } catch {}
            request.connect(outgoing_endpoint);
            openSockets.add(request);
            return request;
        }

        let sock = createSocket();
        function resetSocket() {
            openSockets.delete(sock);
            try { sock.close(); } catch {}
            sock = createSocket();
        }

        let chain = Promise.resolve();
        // Per-target chain depth. Without a cap, a slow or dead peer
        // creates head-of-line blocking and the chain grows unbounded as
        // new sends queue behind it — every queued send retains its
        // payload closure on the heap. The cap rejects new enqueues with
        // {ok:false}; the caller treats this the same as a peer-down
        // condition.
        let chainDepth = 0;

        // `live`, when given, is asked right before the send: a call its caller already settled (rejected on the
        // target's exit, or timed out while it queued here) is not sent at all, so a restarted incarnation never
        // runs a call whose caller was told it failed (rpc/module.md, Target exit).
        return function zmqSender(payload, live) {
            const maxChainDepth = (ß.config?.rpc?.limits?.maxChainDepth) || 100;
            if (chainDepth >= maxChainDepth) {
                try {
                    ß.notice("rpc.chain.full", "target=" + thread, "depth=" + chainDepth, "cap=" + maxChainDepth);
                } catch { /* logging must not throw */ }
                return Promise.resolve({ ok: false, error: transportError("RPC_CHAIN_FULL", "RPC outbound queue is full") });
            }
            chainDepth++;
            outstanding.set(thread, chainDepth);
            chain = chain.then(async () => {
                if (typeof live === "function" && !live()) return { ok: false, error: transportError("RPC_CALL_SETTLED", "call settled before it was sent") };
                try {
                    await sock.send(bson.serialize(payload));
                } catch (e) {
                    resetSocket();
                    return { ok: false, error: transportError("ZMQ_SEND_FAILED", e?.message || String(e)) };
                }
                try {
                    const [response] = await sock.receive();
                    const remote = bson.deserialize(response);
                    return remote;
                } catch (e) {
                    resetSocket();
                    return { ok: false, error: transportError("ZMQ_RECEIVE_FAILED", e?.message || String(e)) };
                }
            }).finally(() => {
                chainDepth = Math.max(0, chainDepth - 1);
                outstanding.set(thread, chainDepth);
            });
            return chain;
        };
    }

    async function incomingProcessor() {
        const sock = new zmq.Reply();
        unlinkStaleSocket(incoming_socket_path);
        await sock.bind(incoming_endpoint);
        openSockets.add(sock);
        for await (const [payload] of sock) {
            const message = bson.deserialize(payload);
            const handler = threadReceivers.get(thread);
            if (handler) {
                let release;
                const acknowledged = new Promise((resolve) => { release = resolve; });
                try {
                    let verdict;
                    try {
                        verdict = await handler(message, acknowledged);
                    } catch (e) {
                        đ(e);
                        await sock.send(bson.serialize({ ok: false, error: transportError("RPC_RECEIVER_FAILED", e?.message || String(e)) }));
                        continue;
                    }
                    // A call the receiver refused at admission (protocol.mjs: a hint to a booting thread) is answered
                    // in its ack, which the caller cannot miss the way it can miss a separate reply.
                    if (verdict?.refused) {
                        await sock.send(bson.serialize({ ok: false, error: verdict.refused }));
                        continue;
                    }
                    // The pid names this incarnation: a caller can tell whose ack it holds when a thread exits.
                    // `ready` is the receiver's own admission evidence (protocol.mjs rpcReceive): false means the call
                    // was queued behind this thread's ready gate. A receiver that says nothing counts as ready.
                    await sock.send(bson.serialize({ ok: true, pid: process.pid, ready: verdict?.ready !== false }));
                } finally {
                    // Admission is final even if the peer disappears before its ack.
                    // Never strand an admitted call or a received reply continuation.
                    release();
                }
            } else {
                await sock.send(bson.serialize({ ok: false, error: transportError("RPC_RECEIVER_MISSING", "No RPC receiver registered for " + thread) }));
            }
        }
    }

    incomingProcessor();
    return outgoingProcessor();
}

export async function initThread(thread) {
    const sender = await init(thread);
    threadSenders.set(thread, sender);
}
