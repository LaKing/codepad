// @DOC Closed-namespace boot gate. Runs the static cross-module scan once at boot and FATALs
// (exit 109) if a closed-namespace invariant regresses. codepad has no 'admin' thread, so the
// gate runs on the primary 'codepad' thread (module.mjs loads on every thread; guarded below).
//
// THIS FILE IS THE LOCAL DELTA — everything else in this module is a verbatim copy of
// /srv/v4-devel/@system-modules/namespace-scan (see module.md). Upstream keeps this gate in
// `module@admin.mjs`, which would never load here. When re-syncing, copy `run/` and KEEP this
// file — but re-check it against upstream's module@admin.mjs, because the gate's pass/fail
// conditions evolve with the scanner (scan-integrity arrived that way).
export default async function () {
    if (ß.THREAD !== "codepad") return;
    this.bootstep(120).register(async function namespaceScanGate() {
        let r;
        try {
            // run/fun/store are closed (no global mirror) — reach this module's own run via the kernel accessor
            r = await ß.ModuleManager.getModuleContext("namespace-scan").run.scan();
        } catch (e) {
            // Fail CLOSED: a scan that could not run proves nothing, so it must not pass the gate.
            đ(e, { stage: "namespace-scan boot gate" });
            process.exit(109);
        }
        // PYRAMID FATAL — enforce scan integrity and the two namespace invariants. exit 109 (distinct
        // from the missing-dependency 108) so a regression is unmissable:
        //   • integrity is DEGRADED → the scan proved nothing (empty/unparsable tree), so it must not pass
        //   • bareConsumers > 0  → a new bare ß.<kind>.X cross-module access (namespace breach)
        //   • cycles.length > 0  → a dependency cycle (pyramid breach — the graph must stay a DAG)
        if (!r.integrity?.ok || r.bareConsumers > 0 || r.cycles.length > 0) {
            ß.error("Closed-namespace invariant violated —",
                "scan integrity:", r.integrity?.status || "DEGRADED",
                r.integrity?.reasons?.join("; ") || "unknown scan failure;",
                r.bareConsumers, "bare cross-module consumer(s);",
                "dependency cycles (over ingress + getModuleContext edges):", r.cycles.length ? r.cycles.join(", ") : "none");
            process.exit(109);
        }
        // REPORT-ONLY (not fatal): service-factory edges (ß.database/ß.id/ß.translate/…) are not yet
        // closed, so they stay out of the gate — but the latent cycles they form are Phase-4 fuses.
        // Surface them loudly so they do not hide until the factory phase.
        if (r.latentCycles?.length) {
            ß.notice("Latent cycles (report-only — would trip the gate once service factories close):",
                r.latentCycles.join(", "));
        }
    });
}
