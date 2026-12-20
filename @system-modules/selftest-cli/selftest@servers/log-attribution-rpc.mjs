// @DOC AC6 cross-thread pin: the selftest marker crosses the RPC hop, and the receiver's lines are attributed to the SAME test.
//
// A suite runs on one thread and reaches the others by RPC. Without the ctx-envelope
// carry, every line a receiver produces on a test's behalf looks operational — which is
// most of what a cross-thread test does, and it is how the noise would come back one
// hop away from where it was fixed.
//
// The negative half is pinned too: the receiver's line must NOT be in the operational
// log. Together they say the marker crossed AND still decides the destination on the
// far side.

import { readFileSync, existsSync } from "fs";

function contains(file, needle) {
    if (!existsSync(file)) return false;
    return readFileSync(file, "utf8").includes(needle);
}

// `runtime/log/current/project.log` is written through `tee` (`@boilerplate/starter.sh:37`), so fd 1
// reaches a PIPE and the file lags the write. Wait for the line rather than assume it.
async function appearsIn(file, needle, ms = 8000) {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
        if (contains(file, needle)) return true;
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return false;
}

export default async function logAttributionRpc() {
    // The rpc surface is a CLOSED namespace — there is no `ß.rpc[module]` mirror.
    // `this` is this module's own context, so `this.rpc` IS selftest-cli's table.
    const probe = this.rpc?.attributionProbe;
    if (typeof probe !== "function") throw new Error("this.rpc.attributionProbe is not loaded — the pin cannot run");

    const here = ß.selftestRoute();
    if (here === false) throw new Error("the caller must be inside a selftest scope");

    // A live, non-task peer that actually carries this handler. Task threads exit
    // when their work is done, so calling one is a race, not a test.
    const peer = ß.thread.list()
        .map((t) => t.name || t)
        .find((name) => name !== ß.THREAD && ß.thread(name)?.lifecycle !== "task" && ß.thread(name)?.lifecycle !== "manual" && typeof probe[name] === "function");
    if (peer === undefined) return; // single-thread deployment — nothing to cross

    const nonce = ß.THREAD + "-" + process.pid + "-" + Date.now();
    const token = "selftest-attribution-rpc-diverted-" + nonce;
    // A CONTROL line the receiver sends to the OPERATIONAL destination is what makes
    // the negative below meaningful: both lines take the same fd-1 → tee → file path
    // in order, so once the control line is visible in project.log, a misrouted token
    // would be visible too. Without it the negative could pass on lag alone.
    //
    // The two strings must be DISJOINT, not prefix-related: a `token + "-control"`
    // control line makes `contains(projectLog, token)` true by substring and the
    // negative fails against itself.
    const control = "selftest-attribution-rpc-control-" + nonce;
    const seen = await probe[peer]({ token, control });

    if (seen === null || seen === undefined) throw new Error("the RPC probe on " + peer + " returned nothing");
    if (seen.thread !== peer) throw new Error("the probe ran on " + seen.thread + ", expected " + peer);
    if (seen.key !== here.key) {
        throw new Error("the selftest marker did not cross the RPC hop to " + peer + ": the receiver saw " + JSON.stringify(seen.key) + ", this test is " + here.key);
    }
    if (seen.probe !== false) throw new Error("an ordinary cross-thread test line must not arrive as a probe route");

    if (!contains(seen.sink, token)) throw new Error("the receiver's line did not reach its own test sink " + seen.sink);

    const projectLog = ß.RUN_LOG + "/project.log";
    if (!await appearsIn(projectLog, control)) {
        throw new Error("the receiver's CONTROL line never reached " + projectLog + " — the negative below would prove nothing, so this is a failure of the pin, not of the mechanism");
    }
    if (contains(projectLog, token)) {
        throw new Error("a line produced on " + peer + " for this test reached the operational log — the marker crossed but did not decide the destination");
    }
}
