// @DOC The label an eval/exec run carries for the rejection policy: "cli <kind>: <first line>", at most 120 characters of the line.
// Sync + pure. ß.eval passes it to ß.unhandledRejection.evalScope, so a floating rejection of the run is reported
// as "unhandledRejection from cli eval: <first line>". eval labels the operator's own code, before the clicmd hook
// prepends `return `; exec labels the file path (or "-" for stdin).
export default function evalOrigin(kind, text) {
    const line = String(text).trim().split("\n")[0].trim();
    return "cli " + kind + ": " + (line.length > 120 ? line.slice(0, 119) + "…" : line);
}
