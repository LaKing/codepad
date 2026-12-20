// @DOC RPC protocol handler for inter-thread calls
//
// Hardening:
//   • Application-level timeout per call. The zmq layer's send/receive
//     timeouts only catch the case where the peer never ack'd the
//     request; a peer that ack'd and then hung its handler would
//     otherwise leak a pendingCall entry forever. The timer always
//     clears the entry and rejects targeted accessors with RPC_TIMEOUT.
//   • Late-reply logging. If a reply arrives after the timer fired,
//     it's dropped (current behaviour) and emits a structured notice
//     so persistent late replies are visible.
//   • Per-target metrics. Counts (pending / completed / timeouts /
//     lateReplies) and recent latency are tracked per target. Exposed
//     via getMetrics() for inspection.
//   • Call timing. Replies carry the receiver's queue/handler split, so a
//     late reply names where its time went (include/callTiming.mjs).
//   • Target exit. Senders.peerExited(exit) rejects at once, with
//     RPC_TARGET_EXITED, the calls pending on the exited incarnation
//     (include/targetExit.mjs decides which); the deadline is only the
//     fallback for a target that is alive but silent.
//   • Hint calls (runners.mjs `.hint()`): refused at admission with
//     RPC_TARGET_NOT_READY while this thread boots, in the transport ack
//     itself, and run on a per-peer chain of their own once it is ready
//     (rpcReceive).
//
// Decision: this file stays whole, above the 250-line goal. One closure per peer holds the pending-call map,
// that peer's metrics, the memory of timed-out calls, the inbound tracker and the execution chain, and the
// three paths that work on them are one state machine keyed by callId: rpcSend creates an entry, rpcReceive
// settles it or recognises a late reply by its absence, executeCall answers the other side, and the shutdown
// drain reads the same maps. Cut into files, those five structures would travel as parameters of every
// function, which moves the coupling into signatures without removing it. What does separate is already out:
// timing (callTiming.mjs), the receive-turn ordering (receiveTurn.mjs), the exit rule (targetExit.mjs), the
// transport (zeromq.mjs) and the runners (runners.mjs).
import path from "node:path";
import { inboundTracker, lateReplySplit, timedOutCalls } from "./callTiming.mjs";
import { afterReceiveTurn, inboundTurn, replyFailureCode } from "./receiveTurn.mjs";
import { belongsToExited, exitMessage } from "./targetExit.mjs";
import { threadSenders, threadReceivers, initThread } from "./zeromq.mjs";

function generateCallId(uri) {
    const [seconds, nanoseconds] = process.hrtime();
    return ß.THREAD + "-rpc@" + uri + `:${seconds}-${nanoseconds}`;
}

function isFunction(i) {
    return Object.prototype.toString.call(i) === "[object Function]" || Object.prototype.toString.call(i) === "[object AsyncFunction]";
}

function rpcError(code, message, details = {}) {
    const err = new Error(message);
    err.code = code;
    err.rpc = details;
    return err;
}

function serializeError(error, fallbackCode = "RPC_REMOTE_ERROR") {
    return {
        code: error?.code || fallbackCode,
        message: error?.message || String(error),
        stack: error?.stack,
    };
}

// Per-target metrics — visible via getMetrics().
// Bounded by the number of remote threads (small fixed set), so the Map
// itself never grows unbounded. recentLatenciesMs is a small ring buffer.
const targetMetrics = new Map();
function metricsFor(target) {
    let m = targetMetrics.get(target);
    if (!m) {
        m = {
            target,
            pending: 0,
            completed: 0,
            failures: 0,
            timeouts: 0,
            lateReplies: 0,
            lastLatencyMs: 0,
            maxLatencyMs: 0,
            recentLatenciesMs: [],
            recentLateReplies: [],
        };
        targetMetrics.set(target, m);
    }
    return m;
}
function recordLatency(m, ms) {
    m.lastLatencyMs = ms;
    if (ms > m.maxLatencyMs) m.maxLatencyMs = ms;
    m.recentLatenciesMs.push(ms);
    if (m.recentLatenciesMs.length > 20) m.recentLatenciesMs.shift();
}

export function getMetrics() {
    const snapshot = [];
    for (const m of targetMetrics.values()) {
        const r = m.recentLatenciesMs;
        const avg = r.length ? Math.round(r.reduce((a, b) => a + b, 0) / r.length) : 0;
        snapshot.push({
            target: m.target,
            pending: m.pending,
            completed: m.completed,
            failures: m.failures,
            timeouts: m.timeouts,
            lateReplies: m.lateReplies,
            lastLatencyMs: m.lastLatencyMs,
            maxLatencyMs: m.maxLatencyMs,
            avgRecentLatencyMs: avg,
            recentLateReplies: m.recentLateReplies.map((split) => ({ ...split })),
        });
    }
    return snapshot;
}

// `kind` is the registry kind the handlers are registered under ("rpc"). A message carries `loader`, the
// DIRECTORY its file sits in (rpc/, rpc@dev/, …): it names the file in every line, the kind resolves the handler.
export default async function (kind) {
    const Senders = new Map();
    // Shutdown bookkeeping: inbound work is counted CONTINUOUSLY —
    // every call enqueued on any peer chain until it finished — and an admission
    // cutoff, set by the drain phase once the process is quiet, refuses later
    // arrivals with RPC_TARGET_LEAVING while the transports are still open to
    // deliver that reply. Outbound pending maps are tracked per peer.
    const inbound = { active: 0, cutoff: false, refused: 0 };
    const drainables = new Map();

    const remotes = ß.thread.list().filter((i) => i !== ß.THREAD);
    for (const thread of remotes) {
        const pendingCalls = new Map();
        const m = metricsFor(thread);
        const timedOut = timedOutCalls();
        const tracker = inboundTracker();
        // The hint chain's own tracker: `ahead` and `blockedBy` describe the chain a call waited in.
        const hintTracker = inboundTracker();

        function rpcSend({ repository, collection, module, loader = kind, file, args, ctx, timeoutMs, hint }) {
            const callId = generateCallId(path.join(repository, collection, module, loader, file));
            const sender = threadSenders.get(thread);

            return new Promise((resolve, reject) => {
                const startedAt = Date.now();
                // The deadline is the CONFIGURED one unless this caller declared its
                // own. A caller that knows its work is long (a whole selftest suite)
                // states a budget for its own call instead of the global limit being
                // raised, which would blind every other caller to a hung handler.
                // TRANSPORT-ONLY: `timeoutMs` rides in the send descriptor, never in
                // the handler's `args`, so no handler schema can collide with it and
                // a local call is unaffected. A BUDGET, NOT AN OFF SWITCH: only a
                // finite positive number is honoured, so `Infinity`, `0` and garbage
                // all fall back to the configured deadline and the timer always fires.
                const declared = Number(timeoutMs);
                const callTimeoutMs = Number.isFinite(declared) && declared > 0 ? declared : (ß.config?.rpc?.limits?.callTimeoutMs) || 30000;

                const failPending = (code, message, extra = {}) => {
                    if (!pendingCalls.has(callId)) return;
                    const entry = pendingCalls.get(callId);
                    pendingCalls.delete(callId);
                    m.pending = pendingCalls.size;
                    m.failures++;
                    if (entry?.timeoutTimer) clearTimeout(entry.timeoutTimer);
                    reject(rpcError(code, message, {
                        target: thread,
                        repository,
                        collection,
                        module,
                        loader,
                        file,
                        callId,
                        elapsedMs: Date.now() - startedAt,
                        ...extra,
                    }));
                };

                // Application-level deadline. If the remote handler ack'd the
                // zmq request but then hung, the zmq timeouts never fire and
                // the pendingCall would otherwise stay forever. The timer now
                // rejects targeted calls; aggregate fanout catches/logs that
                // rejection and keeps best-effort behavior.
                const timeoutTimer = setTimeout(() => {
                    if (pendingCalls.has(callId)) {
                        m.timeouts++;
                        const elapsed = Date.now() - startedAt;
                        const uri = module + "/" + loader + "/" + file;
                        // `acked` says whether the receiver's socket took the call: if it did,
                        // the time went on the receiver, and its late reply will say where.
                        // `ackedReady` is the receiver's word, given at admission, on whether the call
                        // was queued behind its ready gate (null: no ack, or a receiver that said nothing).
                        // It rides on the rejection so the aggregate fanout (include/fanout.mjs) can tell a
                        // call parked behind a booting receiver's gate from a hung handler.
                        const { ackedAt, ackedReady } = pendingCalls.get(callId);
                        timedOut.remember(callId, { uri, startedAt });
                        try {
                            ß.notice("rpc.call.timeout",
                                "target=" + thread,
                                "elapsed=" + elapsed + "ms",
                                "uri=" + uri,
                                "acked=" + (ackedAt ? ackedAt - startedAt + "ms" : "no"),
                                "ready=" + (ackedReady === null ? "unknown" : ackedReady),
                                "pending=" + pendingCalls.size,
                                "callId=" + callId);
                        } catch { /* logging must not throw */ }
                        failPending("RPC_TIMEOUT", "RPC call timed out after " + elapsed + "ms", { acked: ackedAt !== null, ackedReady });
                    }
                }, callTimeoutMs);

                pendingCalls.set(callId, {
                    resolve, reject,
                    repository, collection, module, loader, file,
                    startedAt,
                    ackedAt: null,
                    ackedPid: null,
                    ackedReady: null,
                    timeoutTimer,
                    fail: failPending,
                });
                m.pending = pendingCalls.size;

                if (!sender) {
                    failPending("RPC_NO_SENDER", "No RPC sender for target " + thread);
                    return;
                }

                try {
                    // `hint` travels only when set: an ordinary call's envelope is unchanged.
                    const payload = { callId, repository, collection, module, loader, file, args, ctx, ...(hint === true ? { hint: true } : {}) };
                    sender(payload, () => pendingCalls.has(callId)).then((result) => {
                        // ZeroMQ send/receive completed — if it failed, reject the
                        // pending call immediately instead of waiting for a response
                        // that will never come.
                        if (result?.ok && pendingCalls.has(callId)) {
                            const entry = pendingCalls.get(callId);
                            entry.ackedAt = Date.now();
                            entry.ackedPid = Number.isInteger(result.pid) ? result.pid : null;
                            entry.ackedReady = typeof result.ready === "boolean" ? result.ready : null;
                        }
                        if (result && !result.ok && pendingCalls.has(callId)) {
                            failPending(
                                result.error?.code || "RPC_TRANSPORT_FAILED",
                                result.error?.message || "RPC transport failed",
                                { transport: result.error || null },
                            );
                        }
                    }).catch((error) => {
                        if (pendingCalls.has(callId)) {
                            failPending("RPC_TRANSPORT_THROW", error?.message || String(error), { cause: serializeError(error) });
                        }
                    });
                } catch (error) {
                    failPending("RPC_SEND_THROW", error?.message || String(error), { cause: serializeError(error) });
                }
            });
        }

        // The master's exit notice for this peer: reject what was pending on the exited incarnation now, not at
        // the deadline (include/targetExit.mjs).
        function onExit(exit) {
            const doomed = [...pendingCalls.values()].filter((entry) => belongsToExited(entry, exit));
            const { pid = null, code = null, signal = null, exitedAt = null } = exit;
            for (const entry of doomed) entry.fail("RPC_TARGET_EXITED", exitMessage(thread, exit), { pid, code, signal, exitedAt, acked: entry.ackedPid !== null });
            if (doomed.length === 0) return;
            try {
                ß.notice("rpc.call.target_exited", "target=" + thread, "pid=" + pid, "code=" + code, "signal=" + signal, "rejected=" + doomed.length);
            } catch { /* logging must not throw */ }
        }

        Senders.set(thread, rpcSend);
        drainables.set(thread, { pendingCalls, chain: () => callChain, onExit, inboundLive: () => [...tracker.live(), ...hintTracker.live()] });

        // Per-peer ordered execution chain for INBOUND CALLS. Execution is
        // deliberately decoupled from the zmq ack path: the Reply socket's
        // `for await` loop must turn around in microseconds (the sender's
        // transport-ack deadline is ackTimeoutMs, 5 s), so rpcReceive only CLASSIFIES the message
        // and returns — replies resolve inline, calls enqueue here. The
        // chain preserves per-peer execution order (save→update notify
        // ordering at the receiver relies on it) while a slow handler
        // (a selftest suite, a boot-window ß.ready wait) parks only this
        // queue, never the socket, never reply processing.
        let callChain = Promise.resolve();
        // Hint calls (runners.mjs `.hint()`) of this peer, in their own order. A refresh hint must not wait behind an
        // ordinary call whose handler is slow (an operation notify awaiting a component), and nothing orders an
        // ordinary call against a hint, so the two chains run side by side.
        let hintChain = Promise.resolve();

        async function executeCall({ callId, repository, collection, module, loader, file, args, ctx }, entry, tracker) {
            const sender = threadSenders.get(thread);

            // Buffer inbound IPC calls until this thread's bootSequence has
            // finished. The fast path is a one-flag check; the await only
            // engages during the brief boot window. Gating here (the inbound
            // IPC dispatch boundary) rather than inside the runner is the
            // critical distinction — the runner is also invoked by direct
            // in-process callers (e.g. worker firing its own rpc fanout
            // during its own bootSequence). Gating the runner deadlocks
            // those: the caller is inside bootSequence and ß.ready can
            // only resolve when bootSequence completes. Inbound IPC has
            // no such circularity — the sender is on a different thread.
            // Readiness is also false during STARTUP, so leaving is decided by the
            // shutdown state, never by ß.READY alone. During leaving/draining this
            // thread still serves inbound calls — they are the continuations of work
            // other threads admitted before we left; from the close phase on, new
            // calls are refused at once (RPC_TARGET_LEAVING) instead of timing out.
            const shutdownState = ß.shutdown?.state?.() || "running";
            if (shutdownState === "closing" || shutdownState === "exited") {
                return sender({ callId, error: { code: "RPC_TARGET_LEAVING", message: "RPC target " + ß.THREAD + " is shutting down" } });
            }
            if (!ß.READY && shutdownState === "running") await ß.ready;
            // A ready-gate wait is the `gate` phase of queued (include/callTiming.mjs): the call had not reached its handler.
            tracker.started(entry);

            // Resolve the procedure AFTER the ready gate — during boot the
            // module may simply not have loaded yet; resolving early turned
            // every boot-window call into a false RPC_TARGET_UNAVAILABLE.
            const name = file.split(/[@.]/)[0];
            // rpc namespace is closed (no global mirror) — resolve the local per-thread handler from
            // the manager Registry. resolveRunner reads getModuleExports(module, kind)[name][thread].
            const procedure = ß.ModuleManager.resolveRunner(kind, module, name, ß.THREAD);

            if (!isFunction(procedure)) {
                return sender({
                    callId,
                    timing: tracker.timing(entry),
                    error: {
                        code: "RPC_TARGET_UNAVAILABLE",
                        message: "RPC target unavailable: " + module + "/" + loader + "/" + file + " on " + ß.THREAD,
                    },
                });
            }

            const context = ß.ModuleManager.getModuleContextForResource(module, loader + "/" + file);

            // Permission context for the inbound handler. System is decided ONLY by the
            // handler's own static `system` flag (procedure.system, read locally — never
            // from the wire), so a crafted payload cannot forge elevation. Otherwise the
            // call runs under the propagated caller context (least privilege), or denies
            // (empty context) when none was propagated. `procedure` here is the local
            // accessor (include/runners.mjs localRunner), which carries .system and .raw.
            const raw = procedure.raw || procedure;
            const identity = (procedure.system === true || !procedure.raw)
                ? (fn) => ß.context.runAsSystem(fn)
                : (ctx && ctx.mode === "user")
                    ? (fn) => ß.context.invoke({ user_id: ctx.user_id, groups: ctx.groups, permissions: ctx.permissions, lang: ctx.lang }, fn)
                    : (fn) => ß.context.invoke({}, fn);

            // Selftest attribution, entered OUTSIDE the identity frame so ß.context
            // carries it inward through runAsSystem and through the user context
            // alike (the receiver's elevation is unchanged — it still comes solely
            // from the local handler's static `system` flag). The marker decides
            // which FILE a line is written to and nothing else; it grants no
            // permission and is invisible to authorization. It reaches this wire
            // only from a sibling thread's own selftest frame (see the sender in
            // `rpc/include/runners.mjs`), never from anything a client sent.
            const enter = (ctx && typeof ctx.logTest === "string" && ctx.logTest !== "")
                ? (fn) => ß.context.run(ctx.logTestProbe === true ? { logTest: ctx.logTest, logTestProbe: true } : { logTest: ctx.logTest }, () => identity(fn))
                : identity;

            // Issue #054: the reply share the outbound chain-depth cap, and a cap-drop
            // returns { ok:false } that was previously discarded — so an already-executed
            // handler's reply vanished silently and the remote caller only recovered via
            // its 30 s timeout (misdiagnosed as a hung handler; a committed COMMAND-tier
            // write with the caller seeing failure). We can't make replies block (that
            // reintroduces head-of-line growth), but we CAN make the drop observable and
            // correlatable by callId. This runs inside callChain, off the fast ack path.
            const noteDroppedReply = (ack) => {
                const code = replyFailureCode(ack);
                if (code) ß.notice("rpc.reply.dropped", "target=" + thread, "callId=" + callId, "module=" + module + "/" + loader + "/" + file, "code=" + code);
            };
            try {
                const results = await enter(() => raw.call(context, ...args));
                noteDroppedReply(await sender({ callId, repository, collection, module, loader, file, results, timing: tracker.timing(entry) }));
            } catch (e) {
                noteDroppedReply(await sender({ callId, repository, collection, module, loader, file, error: serializeError(e), timing: tracker.timing(entry) }));
            }
        }

        function rpcReceive(message, acknowledged) {
            const { callId, repository, collection, module, loader, file, args, results, error, timing } = message;

            // Remove a received reply immediately, then settle outside the receive
            // turn. Caller continuations must not delay the transport ack.
            // Replies never wait behind the call-execution queue.
            if (pendingCalls.has(callId)) {
                const entry = pendingCalls.get(callId);
                pendingCalls.delete(callId);
                m.pending = pendingCalls.size;
                if (entry?.timeoutTimer) clearTimeout(entry.timeoutTimer);
                if (entry?.startedAt) recordLatency(m, Date.now() - entry.startedAt);
                afterReceiveTurn(() => {
                    if (error) {
                        m.failures++;
                        entry.reject(rpcError(
                            error.code || "RPC_REMOTE_ERROR",
                            error.message || "RPC remote handler failed",
                            { target: thread, repository, collection, module, loader, file, callId, remote: error },
                        ));
                    } else {
                        m.completed++;
                        entry.resolve(results);
                    }
                }, acknowledged).catch((e) => đ(e, "rpc reply settlement"));
                return;
            }

            // Late reply for a call whose pending entry was cleared by
            // the zmq-level timeout/error branch OR the application-
            // level timeout. `args` is undefined on replies —
            // drop silently rather than attempting to treat the reply
            // as a fresh incoming call. Late replies are counted and
            // logged so persistent timeouts are observable.
            if (args === undefined) {
                m.lateReplies++;
                try {
                    const { split, fields } = lateReplySplit(callId, timedOut.take(callId), timing);
                    m.recentLateReplies.push(split);
                    if (m.recentLateReplies.length > 5) m.recentLateReplies.shift();
                    ß.notice("rpc.call.late_reply",
                        "target=" + thread,
                        ...fields,
                        "callId=" + callId,
                        "total_late=" + m.lateReplies);
                } catch { /* ignore */ }
                // The caller already settled (timed out), so nobody else sees this failure: a call that
                // waited out a booting receiver's gate and then failed there is red here, from the reply
                // itself. No call-id cache is needed: the reply carries its own coordinates.
                if (error) {
                    try {
                        ß.error("rpc.call.late_error",
                            "target=" + thread,
                            "callId=" + callId,
                            "uri=" + module + "/" + loader + "/" + file,
                            "code=" + (error.code || "RPC_REMOTE_ERROR"),
                            error.message || "");
                    } catch { /* logging must not throw */ }
                }
                return;
            }

            // Incoming call — enqueue; the zmq ack must not wait for it. After the
            // admission cutoff nothing is enqueued: the refusal is replied at once.
            if (inbound.cutoff) {
                inbound.refused++;
                const sender = threadSenders.get(thread);
                if (sender) sender({ callId, error: { code: "RPC_TARGET_LEAVING", message: "RPC target " + ß.THREAD + " is shutting down" } }).catch(() => {});
                return;
            }
            const hint = message.hint === true;
            // A hint to a thread that is still booting is refused here, before it is enqueued, so it can never run
            // when the ready gate opens; the caller holds or drops it. The test is executeCall's own gate condition.
            // The refusal is RETURNED, and zeromq.mjs sends it as this message's transport ack: a reply on this
            // thread's own outbound queue to the peer could be dropped (RPC_CHAIN_FULL) after a successful ack,
            // and the caller would wait out its whole deadline. The ack reaches the caller's rpcSend, which fails
            // the pending call with this code at once; a lost ack fails it at the transport-ack deadline.
            if (hint && !ß.READY && (ß.shutdown?.state?.() || "running") === "running") {
                return { refused: { code: "RPC_TARGET_NOT_READY", message: "RPC target " + ß.THREAD + " is not ready" } };
            }
            const chainTracker = hint ? hintTracker : tracker;
            inbound.active++;
            const entry = chainTracker.received(module + "/" + loader + "/" + file);
            const run = (chain) =>
                chain
                    .then(() => inboundTurn(chainTracker, entry, () => executeCall(message, entry, chainTracker), acknowledged))
                    .catch((e) => đ(e, "rpc executeCall " + module + "/" + loader + "/" + file))
                    .finally(() => {
                        inbound.active--;
                        chainTracker.settled(entry);
                    });
            if (hint) hintChain = run(hintChain);
            else callChain = run(callChain);
            // zeromq.mjs puts this in the ack. The test is executeCall's own gate condition, read at admission:
            // false means this call waits behind the ready gate, which the caller's timeout cannot see otherwise.
            return { ready: !(!ß.READY && (ß.shutdown?.state?.() || "running") === "running") };
        }

        threadReceivers.set(thread, rpcReceive);

        initThread(thread);
    }

    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const pendingOutbound = () => [...drainables.values()].reduce((n, d) => n + d.pendingCalls.size, 0);
    // The drain phase: serve continuations until the process is quiet (no inbound
    // call active, no outbound call pending) or the remaining time is used up;
    // THEN cut admission — later arrivals are refused with RPC_TARGET_LEAVING —
    // and wait for whatever slipped in before the cutoff. Replies of refused
    // calls still travel: the transports close only in the close phase.
    // After the cutoff the transports stay open for a short LINGER so a straggler
    // that was already on its way receives the explicit refusal instead of a
    // transport failure once the sockets close. The linger and every poll end by
    // `remainingMs` — the coordinator's handler budget, which already ends before
    // the phase deadline — so a quiet process never overruns its phase. What is
    // still running at the end is returned as `pending`, named per procedure.
    const CUTOFF_LINGER_MS = 500;
    const sleepUntil = (until) => wait(Math.max(1, Math.min(25, until - Date.now())));
    function pendingWork() {
        const now = Date.now();
        const items = [];
        for (const [thread, d] of drainables) {
            for (const e of d.inboundLive()) items.push("inbound from " + thread + ": " + e.uri + " (running " + (now - e.receivedAt) + " ms)");
            for (const call of d.pendingCalls.values()) items.push("outbound to " + thread + ": " + call.module + "/" + call.loader + "/" + call.file);
        }
        return items;
    }
    Senders.drain = async function drain(remainingMs) {
        const deadline = Date.now() + Math.max(0, remainingMs);
        while (Date.now() < deadline && (inbound.active > 0 || pendingOutbound() > 0)) await sleepUntil(deadline);
        inbound.cutoff = true;
        const lingerUntil = Math.min(deadline, Date.now() + CUTOFF_LINGER_MS);
        while (Date.now() < lingerUntil || (Date.now() < deadline && inbound.active > 0)) await sleepUntil(inbound.active > 0 ? deadline : lingerUntil);
        return { inboundActive: inbound.active, pendingOutbound: pendingOutbound(), refused: inbound.refused, cutoff: true, pending: pendingWork() };
    };
    Senders.inbound = () => ({ ...inbound });
    // `exit` is the master's thread:process-exited argument; a thread this process has no peer for is ignored.
    Senders.peerExited = (exit) => drainables.get(exit?.thread)?.onExit(exit);
    return Senders;
}
