// @DOC CLI command: build-manual — builds /manual-<lang>.html for every language into runtime/; the full production release's step
// Decision: an explicit step of deploy-release.sh (production only, after readiness), not something a boot infers from
// ß.MODE, a hostname or a path: a restart or a quick deploy of the production instance must not rebuild the manual.
// The worker runs it because the extraction needs a booted module manager and no servers thread may spend seconds on it.
export default async function ({ args }) {
    if (args[0] !== "build-manual") return;
    if (args.length > 1) return { "build-manual": new Error("Unknown argument: " + args.slice(1).join(" ") + "\nUsage: build-manual") };
    const { built, failed } = await this.run.buildManual();
    const lines = built.map((b) => "manual " + b.lang + ": " + b.bytes + " bytes → " + b.file);
    for (const f of failed) lines.push("manual " + f.lang + ": FAILED — " + (f.error?.message || String(f.error)) + " (its previous file, if any, is kept)");
    // Languages are published one by one, so a partial failure leaves a mix of new and old manuals: say so plainly.
    if (failed.length > 0 && built.length > 0)
        lines.push("note: languages are published one by one; the languages listed above as built are new, the failed ones keep their previous manual");
    this.msg("build-manual: " + built.length + " built, " + failed.length + " failed");
    // An Error value makes the CLI exit 1 (@system-modules/cli/run/command.mjs), so the release sees the failure.
    if (failed.length > 0) return { "build-manual": new Error(lines.join("\n")) };
    return { "build-manual": lines.join("\n") };
}
