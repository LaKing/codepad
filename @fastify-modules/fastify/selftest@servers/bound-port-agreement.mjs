// @DOC Selftest: this thread's registry entry names the port it is ACTUALLY listening on, and the master's threads.list agrees
//
// Ports are acquired rather than declared, so "the registry says 8001" and "the
// socket is on 8001" are now two different claims. Everything downstream — the
// proxy's upstream, the boot line, the CORS allowlist, an operator reading
// runtime/processes/threads.list — trusts the first. This pins them together on every
// servers-role thread, which is the single-instance-testable half of AC1.

import fs from "node:fs";

export default async function () {
    const registry = ß.thread.port();
    if (typeof registry !== "number") throw new Error("this servers thread has no port in the registry");

    const address = this.fastify?.server?.address?.();
    if (!address) throw new Error("this servers thread is not listening");
    if (address.port !== registry) throw new Error("listening on " + address.port + " but the registry says " + registry + " — every downstream consumer would address the wrong port");

    // The master's view. threads.list is rewritten after allocation and again
    // whenever a thread reports a port it had to re-acquire, so an operator
    // reading it and an `ss -ltnp` of the box must never disagree.
    const listing = fs.readFileSync(ß.RUNTIME.processes + "/threads.list", "utf-8");
    const row = listing.split("\n").find((line) => line.split("\t")[0] === ß.THREAD);
    if (row === undefined) throw new Error("this thread has no row in runtime/processes/threads.list");
    const listed = Number(row.split("\t")[3]);
    if (listed !== registry) throw new Error("runtime/processes/threads.list says " + listed + " for " + ß.THREAD + ", the live registry says " + registry);

    // The per-instance values the master resolves must reach every thread —
    // the CORS allowlist, the Socket.IO build constant and the instance tag all
    // read them, and an undefined here would poison all three silently.
    if (typeof ß.PUBLIC_PORT !== "number") throw new Error("ß.PUBLIC_PORT must reach every thread");
    if (typeof ß.VITE_PORT !== "number") throw new Error("ß.VITE_PORT must reach every thread");
    if (typeof ß.INSTANCE_TAG !== "string") throw new Error("ß.INSTANCE_TAG must reach every thread");
}
