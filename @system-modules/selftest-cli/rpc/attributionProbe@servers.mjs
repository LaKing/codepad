// @DOC RPC seam for the selftest log-attribution pin — reports what the RECEIVER's routing guard sees and writes one token line there.
//
// Targeted via `ß.rpc["selftest-cli"].attributionProbe.<thread>({ token })`. Deliberately
// NOT `system = true`: it must run under the propagated caller context, because the
// propagated context is exactly what is being pinned.
//
// The marker rides the RPC ctx envelope (`rpc/include/runners.mjs` stamps it, `include/protocol.mjs`
// enters it). That is the ONE external-looking hop the marker crosses, and it is not
// external: `ipc://` sockets under `ß.RUNTIME.processes/sockets/`, owned by this project's own user, with
// a sibling thread of the same starter at the other end. No packet from a browser, a Fox
// client or any other network peer can reach it — a client-settable log router would let a
// caller make the warnings its own traffic provokes vanish from the operator's log.
export default async function attributionProbe({ token, control } = {}) {
    const route = typeof ß.selftestRoute === "function" ? ß.selftestRoute() : false;
    if (typeof token === "string" && token !== "") ß.ntc(token);
    // The control line is emitted through ß.selftest.probe — still attributed, but
    // sent to the OPERATIONAL destination on purpose. It is the caller's ordering
    // witness: `runtime/log/current/project.log` is written through a pipe, so a negative assertion
    // needs a later line on the SAME path to prove the earlier one would have shown.
    if (typeof control === "string" && control !== "" && typeof ß.selftest?.probe === "function") {
        await ß.selftest.probe(async () => ß.ntc(control));
    }
    return {
        thread: ß.THREAD,
        key: route === false ? null : route.key,
        probe: route === false ? null : route.probe,
        sink: ß.BPLOG + "/tests.log",
    };
}
