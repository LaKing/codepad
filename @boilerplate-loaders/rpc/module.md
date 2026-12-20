# rpc - Cross-thread remote procedure calls over ZeroMQ

Loads `rpc/` handler directories and exposes them as `this.rpc.<name>` accessors on the owning module (`this.ingress(ß.module.<module>).rpc.<name>` from another; there is no `ß.rpc.<module>` global) that route calls between threads via peer-to-peer ZeroMQ Request/Reply over Unix sockets in `runtime/processes/sockets/`, with BSON-serialized payloads.

## Contracts

`module.mjs` returns `afterReceiveTurn` and `replyFailureCode` (`include/receiveTurn.mjs`) on this loader's module context, for the tester's `selftest@worker/rpc-receive-turn`; `inboundTurn`, `inboundTracker` and `lateReplySplit` (the call-timing parts, `include/receiveTurn.mjs` and `include/callTiming.mjs`) for `selftest@worker/rpc-queued-phases`; `getMetrics` (the `ß.rpc._metrics()` snapshot) for `selftest@admin/rpc-slow-handler` (a loader module holds no `selftest/`: `check-loader-selftest-dirs.mjs`), and `protocolURL`/`zeromqURL`, the files tester's `shutdown-child` RPC fixture imports in a child process.

A module author needs the first two subsections, Thread targeting and Permissions context: where a handler runs, how it is called, and under whose authority. The subsections after them describe the transport and its edges.

### Thread targeting

A directory variant (`rpc@dev/`, `rpc@servers/`, `rpc@admin/`) narrows every handler in it to the threads that load that directory: only they hold its accessor and only they are called. Inside a directory, a filename suffix selects where a handler runs: `method.mjs` runs on every thread, `method@admin.mjs` only on the `admin` thread, `method@servers.mjs` on every thread holding the `servers` **role**. Role names are resolved to concrete thread names at load time.

Call-side accessors are keyed by concrete thread name only:

| Pattern | Behavior |
|---------|----------|
| `this.rpc.fn()` | Aggregate fanout to every matching thread; fulfilled results merged with `Object.assign`; per-target rejections are caught and logged — best-effort, one dead peer never fails the whole call |
| `this.rpc.fn.admin()` | Targeted call to one named thread; fail-fast — rejects with a structured `Error` (`error.code`, `error.rpc`) on timeout, transport failure, missing handler, or remote handler exception |
| `this.rpc.fn[ß.THREAD]()` | Local in-process call (no IPC) |
| `this.rpc.fn.admin.timeout(ms)()` | The same targeted call under **this caller's own deadline** instead of the configured one |
| `this.rpc.fn.admin.hint()()` | The same targeted call as a **hint**: a receiver that is still booting refuses it at once with `RPC_TARGET_NOT_READY` (it never runs it, not even after its ready gate opens); a ready one runs it on that peer's hint chain, beside the ordinary calls instead of behind them. Locally `.hint()` returns the accessor itself |
| `this.rpc.fn.withStub(stub, body)` | Within `body`'s own async context every accessor of `fn` (aggregate, per-thread, `.timeout(ms)`) answers `stub(thread, ...args)`; `thread` is null for the aggregate call |

**Hint calls.** A refresh hint (document-drafts' owner notify) must neither park at a booting receiver's ready gate for the 30 s deadline nor wait behind an ordinary call whose handler is slow. `.hint()` binds a runner whose calls carry `hint: true` in the send descriptor (never in `args`; an ordinary call's envelope is unchanged). The receiver decides in `rpcReceive`, before anything is enqueued: while it boots (not `ß.READY`, shutdown state `running`, the ready gate's own condition) it refuses the call with `RPC_TARGET_NOT_READY` inside the transport ack (`zeromq.mjs` sends `rpcReceive`'s `{ refused }` verdict as the ack), so the refusal cannot be lost on the receiver's own outbound queue the way a separate reply can, and a lost ack fails the call at the transport-ack deadline; otherwise the call goes on the peer's hint chain, which keeps the order among that peer's hints, the shutdown cutoff, the permission context and the inbound accounting of the ordinary chain. Hints have no order against ordinary calls, and the configured deadline applies. Only a caller that can hold or drop a refused call uses it (database `include/notifyFanout.mjs` holds it until the next readiness snapshot). Pinned on the real protocol by `@database-modules/document-drafts/selftest@worker/draft-notify-hint-protocol`.

**The per-call deadline.** `rpc-limits.json`'s `callTimeoutMs` (30 s) is the application-level deadline for every call, and it is what catches a handler that ack'd the transport and then hung. A few calls are long BY CONTRACT — `runSelftests` runs a whole suite — and raising the constant for them would blind every other caller. So the caller that knows its work is long declares a budget for its own call: `timeout(ms)` returns a NEW bound runner (the shared accessor keeps the configured deadline; one budgeted call cannot re-arm it), the value rides in the send descriptor and never in the handler's `args`, and only a finite positive number is honoured — `Infinity`, `0` and garbage all fall back to the configured deadline, so the timer always fires. It is a budget, not an off switch. The local accessor answers `timeout()` too (returning itself: a direct invocation has no transport deadline), so a caller need not know whether the target happens to be its own thread. Pinned by `tester@dev/selftest@admin/rpc-slow-handler`.

### Permissions context

RPC handlers run under **least privilege by default**. A handler elevates to system
context (`ß.context.runAsSystem(...)`) **only when it declares it statically**:

```javascript
// rpc/maintenance.mjs
export const system = true;                 // this handler runs as system
export default async function () { ... }
```

The elevation decision is made on the receiver from the handler's own static `system`
flag (read locally, **never from the wire**): a system caller sends only a
`{ mode: "system" }` marker, and the system Symbol itself never traverses IPC, so a
crafted payload cannot forge elevation. Without the flag the handler runs under the
caller's context — locally that is the caller's live async context; cross-thread it is
the propagated plain-data fields (`user_id` / `groups` / `permissions` / `lang`) of a
user caller, or an empty deny-context when no user context was propagated.

Most framework RPC handlers (the cross-thread consistency machinery) declare
`system = true`; declare it only when the handler genuinely needs to bypass
collection-level permissions.

### Selftest log attribution

The ctx envelope also carries `logTest` (and `logTestProbe`) when the CALLER is
inside a registered selftest, and the receiver enters that marker OUTSIDE its
identity frame so `ß.context` carries it inward through `runAsSystem` and the user
context alike. It decides which FILE the receiver's log lines are written to and
nothing else — no permission, no elevation; the receiver's `system` flag is still
read locally and never from the wire.

This is one of exactly two hops the marker crosses (the other is the vmFunction
pool's host-owned job metadata), and it is an INTERNAL one: `ipc://` sockets under
`runtime/processes/sockets/`, owned by this project's own user, sibling threads of the same
starter, no network reach. The EXTERNAL boundaries — channelio, socket.io, the Fox
sockets — carry nothing and read nothing, deliberately: a marker taken off the wire
would let any client reclassify its server-side lines as test output and make the
warnings its own traffic provokes disappear from the operator's log.

Pinned by `@system-modules/selftest-cli/selftest@servers/log-attribution-rpc`.

### Wire protocol

Each thread pair uses two sockets (`<from>-<to>.sock`), both built by `endpointPath()` in
`@boilerplate/core/unix-sockets.mjs`, so the connecting and the binding end compute one path.
When `runtime/processes/sockets/<from>-<to>.sock` would exceed `sun_path` (107 bytes) the pair
moves to `/tmp/bp-<sha256(sockets dir)[:12]>/` (never `/run/user/<uid>`, which logind removes when the
user's last login session ends); the master pre-flight creates that directory (mode 0700) and stops
the boot with `# FATAL: rpc/zeromq: Unix socket path is N bytes (limit 107): <path>` when no
path fits. The ZeroMQ Reply on a socket is
only a transport ack (`{ok: true/false}`); the application response travels back as a
separate request over the reverse socket, correlated by `callId`. A reply is
distinguished from a fresh inbound call by `args === undefined`. Inbound calls that
arrive before the receiving thread finishes booting await `ß.ready`; a call to a handler
that does not exist on the receiver yields a structured `RPC_TARGET_UNAVAILABLE` error.

### Target exit

A call pending on a thread whose process exits is rejected at once with `RPC_TARGET_EXITED`, not at its deadline
(30 s, or a caller's own budget such as the tester's 900 s suite call). The message names the target and the exited
incarnation: `RPC target worker (pid 4242) exited (code null, signal SIGKILL) before replying`; `error.rpc` carries
`pid`, `code`, `signal`, `exitedAt` and `acked`. The caller logs `rpc.call.target_exited target=… pid=… code=… signal=…
rejected=N` once per exit that rejected anything.

- **Exit scope: every exit of the target process**, whatever the code or signal: crash, clean exit 0, task completion,
  a task's failure verdict, intentional restart, SIGKILL, master shutdown. The application reply travels from the
  process that took the call, so once it has exited none can come; a clean exit already served what it could in its
  drain phase. Not covered: the caller's own exit, and the master's death (every thread then exits on `disconnect`).
- **Incarnation correlation: the OS pid, plus the exit time for calls without an ack.** The receiver's transport ack
  carries `pid: process.pid` (`include/zeromq.mjs`); the caller keeps it as the call's `ackedPid`. The master's notice
  carries `{ thread, pid, code, signal, exitedAt }`. A pending call to that thread is rejected iff
  `ackedPid !== null ? ackedPid === exit.pid : startedAt <= exitedAt` (`include/targetExit.mjs`). A call not acked yet
  that started before the exit could only have been meant for the exited process — the master forks the next
  incarnation only after its exit handler ran — so the **exit-before-ack race** is decided at once, not after a
  transport timeout (`receiveTimeout` bounds one transport attempt per queued send, nothing more). A call acked by
  another pid, or started after the exit, belongs to the restarted incarnation and is untouched even by a late or
  repeated notice. Both clocks are this host's, as `include/callTiming.mjs` already assumes.
- **A settled call is never sent.** The outbound chain asks the call's `live()` right before the send
  (`include/zeromq.mjs`); a call rejected on the exit (or timed out) while still queued behind the dead peer is skipped
  (`RPC_CALL_SETTLED`, which nobody awaits). Otherwise the restarted incarnation would run a call whose caller was told
  it failed.
- **Exit-event delivery without displacing a `ß.on` handler.** `ß.on` keeps ONE handler per command, and
  `thread:crashed` / `thread:exited` belong to the thread's IPC layer (`@boilerplate/core/child-process-ipc.mjs`
  ipcThread); a second `ß.on` for them would silently replace those, and `thread:crashed` misses clean exits anyway. So
  the master's ipcBroker sends a command of its own, `thread:process-exited`, to every connected survivor on every exit
  (no log line), and this module's `module.mjs` is its only handler (`ß.on("thread:process-exited", …)` →
  `Senders.peerExited`). It is registered in `module.mjs`, not `include/protocol.mjs`, because the protocol also runs
  under stub-ß fixtures that have no `ß.on`. Precedent: `thread:ports` beside `thread:ready`.
- Regressions: `tester@dev/selftest@worker/rpc-target-exit` (the production protocol in forked stand-in threads: acked
  and unacked calls rejected promptly with pid and exit, the restarted incarnation's calls complete, a rejected queued
  call never reaches it; and a source scan that exactly one file registers the command) and
  `tester@dev/selftest@worker/thread-exit-notice` (the real broker: every kind of exit gives each survivor exactly one
  notice naming the pid).

### Shutdown

The loader registers `rpc` in the coordinator's drain and close phases (`module.mjs`). The shared rules are in `@boilerplate/documentation.md` § Shutdown (audit 204); in short:

- **Close's guaranteed share.** Drain ends `BP_SHUTDOWN_CLOSE_RESERVE_MS` (1 s of 4 s) before the thread deadline, whatever drain does, so the close phase always has a window of about that reserve (plus whatever drain left unused). `closeTransports` gets the handler budget inside it, the window minus the settle margin (about 950 ms at the defaults after a full drain), to flush outstanding replies.
- **Linger and timeouts fit inside the phase.** `Senders.drain(remainingMs())` serves continuations until QUIET (no inbound call running, no outbound call pending), then cuts admission (`RPC_TARGET_LEAVING`) and lingers `min(500 ms, rest of the handler budget)`; every poll sleeps at most until that budget (`include/protocol.mjs`), as does `closeTransports` (`include/zeromq.mjs`). The handler budget ends a settle margin before the phase deadline, so an idle drain resolves before the coordinator stops waiting and writes no abandonment line — also with a budget shorter than the linger.
- **Abandonment names the procedure, at notice level.** What is still running at the end of the budget comes back as `pending`: `inbound from <thread>: <module/loader/file> (running N ms)` (from `inboundTracker().live()`, `include/callTiming.mjs`) and `outbound to <thread>: <module/loader/file>`; close reports unflushed sends the same way. The loader writes no line of its own: the coordinator writes one notice `shutdown: drain: rpc left unfinished work at its deadline: …`. Only a handler that misses its own budget is an error line.
- **Shutdown interruptions: transport is not logging.** When an inbound call's handler fails — also because this thread's close phase already closed the database — `executeCall` catches the rejection and sends it to the CALLER as a serialized error (`include/protocol.mjs`); the receiver writes no line for it, and nothing is classified here. Where that error is logged is the caller's business: if the caller passes it to `đ`/`Đ` or leaves the promise to reject unhandled, the caller's own fault sink asks the caller's coordinator, which recognises a shutdown interruption only when the caller itself is shutting down and a participant there claims the error (`@boilerplate-general/debug-logging/module.md`). The receiver's own fault sinks see only failures that escape `executeCall` (the outer chain's `đ`, e.g. a reply that could not be sent) and the loader's own rejections; those go through the same classification, so a db-closed error reaching them during this thread's close is one `shutdown interruption (đ): db: …` notice and anything else is reported as before.
- Regressions: `tester@dev/selftest@worker/shutdown-child` (B: admitted calls complete and the cutoff refuses; B2: an idle drain at a 300 ms budget logs no abandonment) and `shutdown-coordinator` (budgets, `pending` notice).

### Mixed versions during a quick deploy

A quick deploy restarts threads after the files land, so a caller and a handler can run different versions for a while. The plan of the deploy lists every `rpc:<module>/<name>` contract that the change touches, with its callers and handlers, and the quick deploy refuses a change that leaves a non-optional caller without a handler. Write a call with a computed operation name with a `// @contract rpc:<module>/<name> caller` line above it, or the plan reads it as unresolved and asks for a full restart. Rules and tags: [`@boilerplate/documentation/rollout-contracts.md`](../../@boilerplate/documentation/rollout-contracts.md).

## Architecture and delivery semantics

The framework's IPC is **single-host, process-isolated, best-effort**. Two transports coexist:

1. **Parent-brokered fire-and-forget events** (`ß.emit` / `ß.broadcast` / `ß.to(t).emit`) — for thread lifecycle signals (`thread:ready`, `thread:crashed`, `thread:process-exited`, boot barrier coordination). No ack, no replay, no ordering guarantees.
2. **Peer-to-peer ZeroMQ Request/Reply over Unix sockets** — for `ß.rpc.*` calls.

Neither transport is a durable broker. Use this for control-plane operations (boot ready, thread crash signals), UI refresh notifications (best-effort by design), and internal state-sync where loss is acceptable and recoverable.

### Hardening

The transport has hard caps so a slow or dead peer can't burn unbounded resources:

- **Application-level call timeout.** Every RPC has a deadline (default 30s). If the peer never responds, the pending entry clears and targeted accessors reject with `RPC_TIMEOUT`. Aggregate fanout catches/logs the rejection and keeps best-effort behavior. Logged via `ß.notice("rpc.call.timeout", ...)` with `target`, `elapsed`, `uri`, `acked` (ms from send to the receiver's transport ack, or `no`: with an ack the time went on the receiver), `pending` and `callId` (the late reply carries the same one). The line holds only what the caller knows at its deadline: the receiver's split of the time arrives with the late reply, on the `rpc.call.late_reply` line with the same `callId`. Pitfall: for a call made inside a selftest the two lines land in different files. The timeout fires on a timer armed in the test's log context, so it goes to that thread's `tests.log`; the late reply settles on the transport loop, outside the context, and goes to `project.log`. `tester@dev/selftest@admin/rpc-slow-handler` reports the pair's shared `callId` in its pass note for that reason.
- **Admission readiness and the aggregate's timeout verdict.** The receiver's transport ack carries `ready` (`include/zeromq.mjs`, from `rpcReceive`'s answer): `false` when it admitted the call while its ready gate was closed (executeCall's own condition: not `ß.READY` and still `running`). rpcSend keeps it on the pending entry as `ackedReady` (`null`: no ack, or an older receiver), prints it on `rpc.call.timeout` as `ready=`, and passes `acked` and `ackedReady` on the `RPC_TIMEOUT` rejection's `error.rpc`. The aggregate fanout (`include/fanout.mjs` `fanoutVerdict`) logs exactly one case as a yellow notice, `rpc fanout: target <t> was not ready when it admitted the call …`: the aggregate's own remote call to `<t>` failing with a direct `RPC_TIMEOUT` (no `error.rpc.remote`, `error.rpc.target` = `<t>`) acked with `ready=false`. The decision is keyed on the target's origin, not on the error's fields: a LOCAL target's rejection is always red, because a local handler that propagates its own nested call's not-ready timeout hands the aggregate exactly that error shape (runners.mjs localRunner rethrows unchanged). The call is still queued at the receiver and runs when its gate opens. Everything else stays the red `rpc fanout: target … rejected:` line that `verify.sh`/`ready.sh` CRASH_PATTERN fails on: unacked timeouts, transport failures, `RPC_CHAIN_FULL`, `RPC_TARGET_EXITED`, and a timeout on a receiver that was ready at admission (a hung handler). Targeted accessors reject unchanged. Pinned by `@database-modules/basedata/selftest@worker/rpc-gated-fanout`.
- **Late handler errors are red.** A late reply carrying `error` (the caller already timed out) also logs `ß.error("rpc.call.late_error", target, callId, uri, code, message)` beside `rpc.call.late_reply`. It is built from the reply itself, so it does not depend on the 64-entry timed-out record.
- **Target exit.** Calls pending on an exited target process reject at once with `RPC_TARGET_EXITED` (Contracts, Target exit); the deadline remains the bound for a target that is alive but silent.
- **Caller-visible transport failures.** ZeroMQ send/receive failures, missing receivers, missing target handlers, and remote handler exceptions reject targeted accessors with structured `Error` objects (`error.code`, `error.rpc`) — they do not resolve as indistinguishable `{}` success values.
- **ZeroMQ per-target chain-depth cap.** Each Request socket serializes calls through a promise chain. The chain is capped (default 100); new sends past the cap reject targeted accessors through the normal transport-failure path rather than queuing unbounded. Logged via `ß.notice("rpc.chain.full", ...)`.
- **Late-reply logging.** A reply that arrives after the timer fired is dropped and counted via `ß.notice("rpc.call.late_reply", ...)`. Every reply carries the receiver's `timing` (transport-only, beside `results`), so the line says where the time went (an illustrative line):
  ```
  rpc.call.late_reply target=admin uri=database/rpc/editorPresence@servers.mjs elapsed=31012ms transit=2ms queued=30940ms chain=30936ms turn=3ms gate=1ms handler=1ms return=69ms ahead=1 stalled=180ms blockedBy=database/rpc/operation@servers.mjs:30902+30ms callId=… total_late=1
  ```
  `transit` caller send → receiver receive; `queued` receive → handler start, split into three phases: `chain` receive → the call's turn on the per-peer call chain (its predecessors settled), `turn` → the transport ack sent and one event-loop turn passed (`include/receiveTurn.mjs` `inboundTurn`), `gate` → past the ready gate (`ß.ready` during boot), which is handler start. Adjacent phases share one timestamp, so `chain + turn + gate = queued` exactly (tolerance 0 ms); a phase whose marks are missing (a receiver on older code) prints `?`, never 0. `handler`; `return` the reply's trip back; `ahead` the calls already on the chain at arrival; `stalled` the receiver's event-loop stall time during the call (sampled every 50 ms, up to one tick short per stall; a stall whose sample is still overdue is counted too); `blockedBy` the three longest calls that held the chain while this one waited (each waiting call keeps its own, so a run of quick calls cannot push the long holder out), as `<uri>:<handler ms>+<reply-send ms>`. `stalled` overlaps every phase and the handler (it spans receive → reply): it is not a breakdown of `queued`. A long `chain` with a long `blockedBy` is head-of-line queueing; a long `turn` is a delayed ack or a receiver event loop that did not turn (compare `stalled`); a long `gate` is a call that arrived before the receiver was ready. `timing=none` marks a reply without timing. Mechanism: `include/callTiming.mjs`; pinned by `tester@dev/selftest@admin/rpc-slow-handler` (a timed-out call's `callId` finds its split; chain wait end to end) and `tester@dev/selftest@worker/rpc-queued-phases` (the three phases told apart, the exact sum, unknown as `?`). Persistent late replies with a long `handler` signal that the call timeout is too low for the workload.
- **Per-target metrics.** `ß.rpc._metrics()` returns a snapshot per remote thread:
  ```javascript
  [{
      target: "worker",
      pending: 0,        // currently in-flight
      completed: 142,    // total successful round-trips
      failures: 0,       // total rejected calls
      timeouts: 0,       // total application-level timeouts
      lateReplies: 0,    // total replies dropped because pending was cleared
      lastLatencyMs: 1,
      maxLatencyMs: 8,
      avgRecentLatencyMs: 1,   // rolling average of last 20 calls
      recentLateReplies: [],   // the last 5 late replies' split: { callId, uri, elapsedMs, transitMs, queuedMs, chainMs, turnMs, gateMs, handlerMs, returnMs, ahead, stalledMs, blockedBy }
  }, ...]
  ```

**Context-scoped stubs.** A selftest that needs an rpc to answer differently uses `withStub` (`include/rpc-stubs.mjs`, the twin of the hooks loader's `withStub`): the stub lives in an AsyncLocalStorage store, so it answers only calls started inside `body` (awaits, timers, promise continuations there), and every other caller on the thread — real traffic, a concurrent test — keeps the real accessor. Inbound calls from other threads are not stubbed. Nested stubs stack. `withStub` is not enumerable, so the accessor's keys stay the thread names. Never assign to an accessor: it changes the call for the whole thread. Pinned by `tester@dev/selftest@worker/rpc-stub-scope` (isolation, plus a lexical scan for `rpc.<name>… =`).

## Pitfalls

- **`RPC_TARGET_EXITED` on an acked call does not mean nothing happened.** The handler may have committed effects before its process died, exactly as with a timeout. `error.rpc.acked` says whether the receiver had taken the call.
- **The gated-timeout notice is not a delivery confirmation.** The receiver only said it queued the call behind its ready gate. If the handler later fails, the red `rpc.call.late_error` says so. If it hangs, or the receiver exits before its gate opens, only the yellow notice was written. A receiver that is booting but not yet bound, or that acks after `ackTimeoutMs`, gives no `ready` evidence and stays red.
- **A call already inside the transport's send step can still reach a new incarnation.** The never-sent rule checks before the send; a send that is waiting for a peer (up to `sendTimeout`, 1 s) when the old process dies is delivered if a new one binds within that second. A restart boots for longer, but nothing guarantees it.
- **A second `ß.on("thread:process-exited")` anywhere disables target-exit rejection silently** (one handler per command). `tester@dev` thread-exit-single-subscriber scans for it in every module drive; harness files, which run with a stub ß, are excluded.
- **Prompt rejections make aggregate fanout's red `rpc fanout: target … rejected` line prompt too.** A call that was really lost on an exiting peer used to log it after 30 s (or never, when the caller exited first); it now logs at once.
- **A relocated socket directory outlives the instance.** On a project root long enough to relocate the zeromq sockets, `/tmp/bp-<hash>` is reused across restarts and is not removed at shutdown; systemd-tmpfiles leaves it while a live socket keeps it non-empty, and a reboot clears it. The predictable name lets another local user squat it. A directory of that name that this uid does not own, or that others can write, is refused at boot: remove it. The base is a fixed path on purpose — `XDG_RUNTIME_DIR` or `TMPDIR` differ between a service and an SSH session, and both ends must compute the same path. It is not `/run/user/<uid>`: the service holds no login session, so an operator's SSH logout would delete the directory under the running instance.
- **No role accessors on the call side.** `this.rpc.fn.servers()` is undefined even though `method@servers.mjs` is a valid filename target — roles expand to thread names at load time, and accessors are keyed by thread name only. Target a specific thread (`.worker()`) or use the aggregate fanout.
- **System elevation does not travel.** A system caller invoking a **non-system** handler cross-thread gets an empty deny-context on the receiver, while the same call made locally inherits the caller's live (system) context. If a handler must run elevated when called over IPC, it must declare `export const system = true` itself.
- **Not durable.** Don't use RPC for load-bearing workflows where a lost call causes data drift (e.g. worker consistency updates for derived data) — that needs an outbox or durable broker, not this transport.
- **`config/limits.mjs` loads via the config-loader post-pass (issue #026).** Because this rpc module and the config loader share the `*-loaders` collection, the loader registers only after the collection's directory loaders already ran — so it was historically missed. The config loader now post-scans already-loaded modules, so `ß.config.rpc.limits` IS populated. `include/protocol.mjs` (call timeout) and `include/zeromq.mjs` (chain depth) still read it defensively (`ß.config?.rpc?.limits?.x || <default>`), so the inline defaults double as the fallback; editing `rpc-limits.json` and restarting changes the effective values.

Inbound call execution waits for the transport acknowledgement send to complete,
then yields one event-loop turn before invoking handlers. A yield alone is not a
send-completion guarantee. This prevents synchronous handler work from blocking
its own acknowledgement, while retaining per-peer execution order. Reply-drop
logs report the actual transport code; RPC_CHAIN_FULL is distinct from
ZMQ_SEND_FAILED/ZMQ_RECEIVE_FAILED. The verifier treats dropped replies as failures.
Regression: tester@dev/rpc-receive-turn. Queue caps and call deadlines remain
unchanged; this transport change does not alter collection-pattern semantics.

The sender's transport-ack deadline is `rpc-limits.json` `ackTimeoutMs` (default
5 s, formerly a fixed 1 s). Under cgroup CPU throttling a receiver's event loop
answered a delivered reply after more than 1 s; the sender cannot distinguish that
from loss, so it reset its socket and logged `rpc.reply.dropped`. A late ack is not
a delivery guarantee either way, and dropped replies still fail the verifier.

Reply settlement uses the same explicit acknowledgement fence before resolving/rejecting the caller promise: its
synchronous continuations can otherwise block acknowledgement just like inbound
handler work. Pending entries and deadlines are cleared as soon as replies arrive;
settlement is independent of the per-peer call execution chain. The receive-turn
regression covers both incoming execution and outgoing caller continuation order.
