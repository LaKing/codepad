// @DOC Selftest: dependency-drift pure helpers — semver ordering, declaration name extraction, changelog parsing (newest-first wins)
export default async function () {
    const semverCompare = this.fun.semverCompare;
    const packageName = this.fun.packageName;
    const parse = this.fun.parseDependencyChangelog;

    if (semverCompare("4.0.7", "4.1.1") !== -1) throw new Error("4.0.7 must sort below 4.1.1");
    if (semverCompare("4.1.1", "4.1.1") !== 0) throw new Error("equal versions must compare 0");
    if (semverCompare("4.10.0", "4.9.9") !== 1) throw new Error("4.10.0 must sort above 4.9.9 (numeric, not lexical)");
    if (semverCompare("v5.0.0-beta.1", "5.0.0") !== -1) throw new Error("prerelease must sort below its release; v prefix tolerated");

    if (packageName("vuetify") !== "vuetify") throw new Error("plain name must pass through");
    if (packageName("@mdi/font@^7.4") !== "@mdi/font") throw new Error("scoped name must lose its version range");
    if (packageName("--save qrcode@1.5.4") !== "qrcode") throw new Error("flags must be skipped, version stripped");

    const md = [
        "# Dependency changelog — demo",
        "",
        "<!-- @generated dependency-drift -->",
        "",
        "## 2026-06-11 03:00",
        "",
        "- `vuetify` 4.0.7 → 4.1.1",
        "- `marked` 18.0.4 installed, 19.0.0 available on npm",
        "",
        "## 2026-06-01 12:00",
        "",
        "- `vuetify` 4.0.7 (baseline)",
        "- `marked` 18.0.4 (baseline)",
        "",
    ].join("\n");

    const { installed, available } = parse(md);
    if (installed.vuetify !== "4.1.1") throw new Error("newest installed record must win, got " + installed.vuetify);
    if (installed.marked !== "18.0.4") throw new Error("available-on-npm lines must not change the installed record, got " + installed.marked);
    if (available.marked !== "19.0.0") throw new Error("available record must be parsed, got " + available.marked);
    if (available.vuetify !== undefined) throw new Error("no available record for vuetify must yield undefined");
}
