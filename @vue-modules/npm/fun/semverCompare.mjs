// @DOC Compares two semver-ish version strings: returns -1/0/1 (prerelease sorts below its release; leading "v" tolerated)
export default function semverCompare(a, b) {
    const parse = (v) => {
        const [core, ...pre] = String(v).trim().replace(/^v/, "").split("-");
        return {
            parts: core.split(".").map((n) => parseInt(n, 10) || 0),
            prerelease: pre.join("-"),
        };
    };

    const A = parse(a);
    const B = parse(b);

    for (let i = 0; i < Math.max(A.parts.length, B.parts.length); i++) {
        const x = A.parts[i] || 0;
        const y = B.parts[i] || 0;
        if (x !== y) return x < y ? -1 : 1;
    }

    // Equal core: a prerelease sorts below the plain release; two prereleases compare as strings
    if (A.prerelease && !B.prerelease) return -1;
    if (!A.prerelease && B.prerelease) return 1;
    if (A.prerelease !== B.prerelease) return A.prerelease < B.prerelease ? -1 : 1;
    return 0;
}
