// @DOC Parses a module's dependency-changelog.md (newest-first) into { installed, available } maps of package → last recorded version
export default function parseDependencyChangelog(text) {
    const installed = {};
    const available = {};

    if (typeof text !== "string") return { installed, available };

    for (const line of text.split("\n")) {
        // "- `pkg` 4.1.1 (baseline)"  or  "- `pkg` 4.0.7 → 4.1.1"
        const record = line.match(/^- `([^`]+)` (?:(\S+) → )?(\S+?)( \(baseline\))?$/);
        if (record) {
            const [, name, , version] = record;
            if (installed[name] === undefined) installed[name] = version;
            continue;
        }

        // "- `pkg` 4.1.1 installed, 4.2.0 available on npm"
        const ahead = line.match(/^- `([^`]+)` (\S+) installed, (\S+) available on npm/);
        if (ahead) {
            const [, name, , latest] = ahead;
            if (available[name] === undefined) available[name] = latest;
        }
    }

    return { installed, available };
}
