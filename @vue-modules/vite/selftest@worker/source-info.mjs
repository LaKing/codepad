// @DOC Selftest: the sourceInfo vite plugin (include/source-info.mjs) resolves the `#!ß module #!`
// and `#!ß source #!` markers from the file's path relative to the buildroot. Regression guard for
// the symlinked-project failure: when the project is reached through a symlink (/srv/D250-project ->
// /srv/D250) the legacy runtime alias keeps the symlink path while vite emits realpath ids, so a buildroot joined off
// the legacy runtime alias made path.relative() escape the root and every component compiled with module === "..".
// The browser then sent that as its channel module and channelio's handler lookup rejected each
// component with "Missing Components onSetup handler" — the whole admin panel dead, reported as a
// runtime fault though the fault was in the build. The plugin now throws on an escaping id.
import sourceInfo from "../include/source-info.mjs";

const BUILDROOT = "/srv/app/var/vue/admin";
const SRC = 'const module = "#!ß module #!";\nconst channel = "#!ß source #!";\n';

function eq(what, actual, expected) {
    if (actual !== expected) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

export default async function () {
    const plugin = sourceInfo(BUILDROOT);

    // ── 1. The happy path: an id inside the buildroot yields module + source. ──
    const ok = plugin.transform(SRC, `${BUILDROOT}/adminpage/Home.vue`);
    eq("module resolves to the module directory", ok.code.includes('const module = "adminpage";'), true);
    eq("source resolves to the component basename", ok.code.includes('const channel = "Home";'), true);

    // ── 2. Files carrying no marker are skipped untouched (the hot-path gate). ──
    eq("marker-free source is not transformed", plugin.transform("export default {};\n", `${BUILDROOT}/adminpage/Home.vue`), null);
    eq("non-vue/mjs files are skipped", plugin.transform(SRC, `${BUILDROOT}/adminpage/style.css`), null);
    eq("node_modules is skipped", plugin.transform(SRC, `${BUILDROOT}/adminpage/node_modules/x/Home.vue`), null);

    // ── 3. THE REGRESSION: an id outside the buildroot must throw, not emit "..". ──
    // This is exactly the symlink mismatch — buildroot on the /srv/app-project path,
    // vite id on the realpath. Silently emitting module === ".." is what broke admin.
    const escaping = sourceInfo("/srv/app-project/var/vue/admin");
    let threw = null;
    try {
        escaping.transform(SRC, `${BUILDROOT}/adminpage/Home.vue`);
    } catch (err) {
        threw = err;
    }
    if (threw === null) throw new Error("an id resolving outside the buildroot must throw — it previously compiled to module \"..\" and broke every channelio component");
    eq("the throw names the offending buildroot", threw.message.includes("outside buildroot"), true);

    // ── 4. Shebangs and other non-marker `#!` sequences survive the replace. ──
    const shebang = plugin.transform('#!/usr/bin/env node\nconst module = "#!ß module #!";\n', `${BUILDROOT}/adminpage/Home.mjs`);
    eq("a shebang is not eaten by the marker replace", shebang.code.startsWith("#!/usr/bin/env node"), true);
}
