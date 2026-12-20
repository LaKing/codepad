// @DOC Which pending RPC calls die with an exited target process, and how their rejection names that incarnation
//
// Fed by the master's `thread:process-exited` notice ({ thread, pid, code, signal, exitedAt }, core/child-process-ipc.mjs)
// through Senders.peerExited (protocol.mjs), registered in ../module.mjs. Pure: protocol.mjs owns the pending map.

// The incarnation that ACKED a call owns it: the receiver's transport ack carries its pid (zeromq.mjs). A call not acked
// yet belongs to the exited incarnation when it started at or before the exit: the master forks the next incarnation
// only after its exit handler ran, so nothing else existed to take it. That is the exit-before-ack race, decided at
// once instead of after a transport timeout. A call started later, or acked by another pid, is the new incarnation's.
// Both clocks are this host's (callTiming.mjs relies on the same).
export function belongsToExited(entry, exit) {
    if (entry.ackedPid !== null && entry.ackedPid !== undefined) return entry.ackedPid === exit.pid;
    return typeof exit.exitedAt === "number" && entry.startedAt <= exit.exitedAt;
}

export function exitMessage(thread, exit) {
    return "RPC target " + thread + " (pid " + (exit.pid ?? "?") + ") exited (code " + exit.code + ", signal " + exit.signal + ") before replying";
}
