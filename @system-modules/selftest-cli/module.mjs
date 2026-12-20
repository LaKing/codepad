// @DOC Records the AC6 boot witness for selftest log attribution — the one line of module code behind the `selftest` CLI command's module
/* @DOC
This module exists for the `selftest` CLI command (`hooks/clicmd.selftest.mjs`). It gained a
`module.mjs` for one reason: the regression pin for selftest log attribution needs a witness
taken at a moment the selftest RUNNER does not own.

`selftest/log-attribution.mjs` can prove that a line logged INSIDE a test is classified as test
output. It cannot, from inside a test, prove the other half — that a line logged OUTSIDE one is
NOT — because everything it can execute is inside the scope by construction. A pin that only
proves the positive proves half the contract, and the half it drops is the one that catches
over-diversion: a guard that classified every line as test output would pass it.

Module load is the vantage. It runs during the modules-suffix pass, before the tester thread
exists, so `ß.selftestRoute()` MUST answer `false` here — and the token emitted through a real
logger MUST reach `runtime/log/current/project.log` and MUST NOT reach `runtime/log/<run>/threads/<starter>.<thread>/<attempt>/tests.log`. The witness
is recorded rather than recomputed later, because "what did the guard answer at boot" is not a
question anything can ask afterwards.
*/
export default async function () {
    // The holder is MUTATED, never reassigned: the selftest reads it through the
    // module context after `module.mjs`'s return has been Object.assign'd.
    const attributionWitness = {
        // What the routing guard answered for an ordinary, outside-any-test line.
        route: typeof ß.selftestRoute === "function" ? ß.selftestRoute() : "ß.selftestRoute missing",
        // What the runner's diagnostic accessor answered at the same moment.
        active: typeof ß.selftest?.active === "function" ? ß.selftest.active() : "ß.selftest.active missing",
        // A token no other line in the process can produce. The pid keeps it unique
        // across restarts, so a stale file cannot satisfy the assertion.
        token: "selftest-attribution-boot-witness-" + ß.THREAD + "-" + process.pid,
    };

    // A REAL logger, on the ordinary gray fd-1 path — the same seam every
    // operational line takes. Nothing about this call is special-cased.
    ß.log(attributionWitness.token);

    return { attributionWitness };
}
