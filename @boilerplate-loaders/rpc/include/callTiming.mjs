// @DOC Where an RPC call's time went: transit, receiver queue wait (chain, receive turn, ready gate), handler time, reply return and event-loop stalls, so a timeout or late reply explains itself
/* @DOC
## Call timing (diagnostic only)

A call's deadline measures everything between the caller's send and the reply:
the caller's outbound transport chain, the receiver's per-peer call chain
(`protocol.mjs`, callChain: inbound calls from one peer run in order, to
completion), the handler itself, and the reply's own trip back through the
receiver's outbound chain. A bare "timed out after 30014ms" cannot tell a
handler that is slow from one that waited behind another, or from a receiver
whose event loop did not turn.

The RECEIVER measures its part and sends it with every reply as `timing`
(transport-only, beside `results`/`error`, never in the handler's answer). The
CALLER keeps a timed-out call's start for a while, so when its reply arrives late
the `rpc.call.late_reply` line splits the elapsed time:

  transit  caller send → receiver receive (the caller's outbound chain, the ack path)
  queued   receive → handler start, split into three phases that add up to it exactly:
    chain  receive → the call's turn on this peer's chain (the calls ahead of it settled)
    turn   → the transport ack sent and one event-loop turn passed (receiveTurn.mjs)
    gate   → past the ready gate (ß.ready during boot), i.e. handler start
  handler  the handler itself
  return   handler end → reply received by the caller (the receiver's outbound chain)
  ahead    calls already on this peer's chain when this one arrived
  stalled  how long the receiver's event loop did not turn during the call
  blockedBy  the three longest calls that ran on this peer's chain while it waited,
           as `<module>/<loader>/<file>:<handler ms>+<reply-send ms>`

Adjacent phases share one stored `Date.now()`, so chain + turn + gate === queued
(tolerance 0 ms). A phase whose marks are missing is null and prints `?`, never 0
(a peer on older code sends none). `stalled` spans receive → reply: it overlaps
every phase and the handler, and is not a breakdown of `queued`.

A long `chain` with `blockedBy` naming a long handler is head-of-line queueing; a
long `turn` is a delayed ack or a receiver event loop that did not turn (compare
`stalled`); a long `gate` is a call that arrived before the receiver was ready.

The caller's `rpc.call.timeout` line carries none of this: it is written at the
caller's deadline, before any reply. The receiver's split arrives with the late
reply, whose `rpc.call.late_reply` line has the same `callId`.

Both ends read `Date.now()`: threads are processes of one host, so the clocks
agree to the millisecond. Nothing here changes ordering, admission or deadlines.
*/

// The event-loop stall sampler: a timer that should fire every TICK_MS records how
// late it fired. A stall reads short by up to one tick (it may begin mid-tick), and
// stalls under STALL_MIN_MS are not kept. A stall that has ended but whose overdue
// tick has not run yet is counted at snapshot time (`overdueMs`): the reply's
// continuation can run before the sampler in the same loop turn. 1024 stalls of at
// least TICK_MS + STALL_MIN_MS each cover more than a 30 s deadline. Unref'd, so it
// never keeps a thread alive; one per process.
const TICK_MS = 50;
const STALL_MIN_MS = 20;
const STALLS_KEPT = 1024;
const stalls = [];
let sampler = null;
let lastTick = Date.now();

function startSampler() {
    if (sampler !== null) return;
    lastTick = Date.now();
    sampler = setInterval(() => {
        const now = Date.now();
        const late = now - lastTick - TICK_MS;
        lastTick = now;
        if (late < STALL_MIN_MS) return;
        stalls.push({ at: now, ms: late });
        if (stalls.length > STALLS_KEPT) stalls.shift();
    }, TICK_MS);
    if (typeof sampler.unref === "function") sampler.unref();
}

function overdueMs(now) {
    const late = now - lastTick - TICK_MS;
    return sampler !== null && late >= STALL_MIN_MS ? late : 0;
}

// Stall time inside (from, to], `to` being now: recorded stalls plus the overdue one.
function stalledMs(from, to) {
    let total = 0;
    for (const stall of stalls) if (stall.at > from && stall.at <= to) total += Math.min(stall.ms, stall.at - from);
    return total + Math.min(overdueMs(to), to - from);
}

const BLOCKERS_SHOWN = 3;

// Keeps a waiting call's BLOCKERS_SHOWN longest predecessors, longest first.
function noteBlocker(entry, call) {
    entry.blockers.push(call);
    entry.blockers.sort((a, b) => b.settledAt - b.startedAt - (a.settledAt - a.startedAt));
    if (entry.blockers.length > BLOCKERS_SHOWN) entry.blockers.pop();
}

// A phase between two marks; null (unknown) when either mark was never set.
function phase(from, to) {
    return from === null || to === null ? null : to - from;
}

// One per peer call chain, receiver side. `received` when the call is classified
// (before it is enqueued), `dequeued` and `entered` by receiveTurn.mjs inboundTurn
// (the chain turn, then the ack and one loop turn), `started` after the ready gate, `timing` right before
// the reply is sent, `settled` when the chain link ends (after the reply's send).
// Every call that settles while another one waits is ahead of it on the chain, so
// each waiting call collects its own longest blockers as they settle: no shared
// history that a run of quick calls could push the long holder out of. Storage is
// BLOCKERS_SHOWN per call on the chain.
export function inboundTracker() {
    startSampler();
    const waiting = new Set();
    // Received and not yet settled: what the shutdown drain names when it cuts work off.
    const live = new Set();
    let onChain = 0;
    return {
        received(uri) {
            const entry = { uri, receivedAt: Date.now(), ahead: onChain++, dequeuedAt: null, enteredAt: null, startedAt: null, endedAt: null, blockers: [] };
            waiting.add(entry);
            live.add(entry);
            return entry;
        },
        live: () => [...live],
        dequeued(entry) {
            entry.dequeuedAt = Date.now();
        },
        entered(entry) {
            entry.enteredAt = Date.now();
        },
        started(entry) {
            entry.startedAt = Date.now();
            waiting.delete(entry);
        },
        timing(entry) {
            const now = Date.now();
            const startedAt = entry.startedAt ?? now;
            entry.endedAt = now;
            return {
                receivedAt: entry.receivedAt,
                queuedMs: startedAt - entry.receivedAt,
                chainMs: phase(entry.receivedAt, entry.dequeuedAt),
                turnMs: phase(entry.dequeuedAt, entry.enteredAt),
                gateMs: phase(entry.enteredAt, entry.startedAt),
                handlerMs: now - startedAt,
                ahead: entry.ahead,
                stalledMs: stalledMs(entry.receivedAt, now),
                blockedBy: entry.blockers.map((call) => call.uri + ":" + (call.endedAt - call.startedAt) + "+" + (call.settledAt - call.endedAt) + "ms"),
                repliedAt: now,
            };
        },
        settled(entry) {
            onChain = Math.max(0, onChain - 1);
            waiting.delete(entry);
            live.delete(entry);
            entry.blockers = [];
            if (entry.startedAt === null) return;
            const settledAt = Date.now();
            const call = { uri: entry.uri, startedAt: entry.startedAt, endedAt: entry.endedAt ?? settledAt, settledAt };
            for (const other of waiting) noteBlocker(other, call);
        },
    };
}

// Caller side: a timed-out call's uri and start, kept until its late reply arrives.
// Bounded: a reply that never comes must not retain its entry for ever.
const TIMED_OUT_KEPT = 64;
export function timedOutCalls() {
    const calls = new Map();
    return {
        remember(callId, call) {
            calls.set(callId, call);
            if (calls.size > TIMED_OUT_KEPT) calls.delete(calls.keys().next().value);
        },
        take(callId) {
            const call = calls.get(callId) ?? null;
            calls.delete(callId);
            return call;
        },
    };
}

// The late reply's split, as the structured record (kept in the metrics, with the
// callId its timeout line named) and the `key=value` fields of its notice. Either side
// may be missing: a call forgotten past TIMED_OUT_KEPT, or a reply from a receiver
// without timing; a missing phase stays unknown.
export function lateReplySplit(callId, call, timing, now = Date.now()) {
    const split = { callId, uri: call?.uri ?? null, elapsedMs: call ? now - call.startedAt : null };
    if (timing && typeof timing === "object") {
        Object.assign(split, {
            transitMs: call ? timing.receivedAt - call.startedAt : null,
            queuedMs: timing.queuedMs,
            chainMs: timing.chainMs ?? null,
            turnMs: timing.turnMs ?? null,
            gateMs: timing.gateMs ?? null,
            handlerMs: timing.handlerMs,
            returnMs: now - timing.repliedAt,
            ahead: timing.ahead,
            stalledMs: timing.stalledMs,
            blockedBy: Array.isArray(timing.blockedBy) ? timing.blockedBy : [],
        });
    }
    const ms = (value) => (value === null || value === undefined ? "?" : value + "ms");
    const fields = ["uri=" + (split.uri ?? "?"), "elapsed=" + ms(split.elapsedMs)];
    if (split.queuedMs === undefined) fields.push("timing=none");
    else
        fields.push(
            "transit=" + ms(split.transitMs),
            "queued=" + ms(split.queuedMs),
            "chain=" + ms(split.chainMs),
            "turn=" + ms(split.turnMs),
            "gate=" + ms(split.gateMs),
            "handler=" + ms(split.handlerMs),
            "return=" + ms(split.returnMs),
            "ahead=" + split.ahead,
            "stalled=" + ms(split.stalledMs),
            "blockedBy=" + (split.blockedBy.length > 0 ? split.blockedBy.join(",") : "none"),
        );
    return { split, fields };
}
