// @DOC Vite plugin to inject module/source info into components
/* Usage

const module = "#!ß module #!";
const channel = "#!ß source #!";

*/

import path from "node:path";

export default function sourceInfo(buildroot) {
    const fileRegex = /\.(vue|mjs)($|\?)/;
    // Marker prefix is the cheap fast-path check. Real markers are always
    // `#!ß <kind> #!`; the leading `#!ß ` (four chars) is a much more
    // specific test than the bare `#!` and avoids waking the regex pass
    // for files that contain `#!` only via shebangs / embedded scripts.
    const MARKER_PREFIX = "#!ß ";
    const MARKER_PATTERN = /#!ß (file|module|source) #!/g;

    return {
        name: "sourceInfo",
        transform(src, id) {
            if (!fileRegex.test(id)) return null;
            if (id.split("/").includes("node_modules")) return null;
            // Hot path: most .vue/.mjs files contain no marker. A single
            // String.includes skips the regex pass entirely for those.
            // [PLUGIN_TIMINGS] on d250.hu showed sourceInfo at 62% of
            // admin build cost; with this gate the cost shifts to only
            // the small set of files actually carrying placeholders.
            if (!src.includes(MARKER_PREFIX)) return null;

            const relativePath = path.relative(buildroot, id);
            const parts = relativePath.split(path.sep);
            const module = parts[0];
            const source = parts.pop().split(".")[0];

            // Fail loudly instead of baking a bogus module name into the bundle. An id
            // outside the buildroot means buildroot and vite's resolved root disagree —
            // in practice a symlinked project path (ß.RUNTIME.root keeping the symlink while vite
            // emits realpaths). The old silent behaviour shipped `module === ".."` to the
            // browser, and channelio refused every component as an unknown channel address —
            // a build fault that would show only as a runtime refusal.
            if (module === ".." || module === "") {
                throw new Error(`sourceInfo: "${id}" resolves outside buildroot "${buildroot}" — pass the realpath'd vite root as buildroot.`);
            }

            // Single-pass regex replace. The previous `split("#!") + loop +
            // concat` allocated a chunk array proportional to file length
            // and silently dropped any non-marker `#!` from the result —
            // notably, `#!/usr/bin/env node` shebangs in transformed .mjs
            // files lost their leading `#!`. Using an anchored pattern
            // here means non-marker `#!` characters survive untouched.
            const code = src.replace(MARKER_PATTERN, (_, kind) =>
                kind === "file" ? id : kind === "module" ? module : source,
            );
            return { code, map: null };
        },
    };
}
