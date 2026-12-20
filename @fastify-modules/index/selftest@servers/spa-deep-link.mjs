// @DOC Pins the file-vs-SPA decision in `hooks@servers/route.index.mjs`.
/* global ß */
//
// The rule used to be "the URI contains a dot, therefore it is a file", which 404'd every SPA
// deep link whose route carried a domain name — /workspace/flexpont.com-project,
// /workspace/d250.hu-project. It only showed on refresh or a pasted link, because client-side
// navigation never asks the server, so it survived a long time looking like a working app.
//
// Two properties are asserted together, and the tempting simplifications each break one:
// serve the SPA for anything dotted-and-missing (a deleted hashed asset then answers with HTML
// a browser reports as "Unexpected token '<'"), or go back to an extension allowlist (a new
// TLD 404s again). Nothing here may reach outside the build root either — an existence answer
// about a path outside it is a question this must not answer.
//
// Drives the real exported decision, not a copy. Safe on a live thread: one temp directory
// under ß.RUNTIME.temporary, no network, no shared state.
import { promises as fs } from "fs";
import path from "path";
import { relativeUri, resolveTarget } from "../hooks@servers/route.index.mjs";

function assert(condition, message) {
    if (!condition) throw new Error("spa-deep-link: " + message);
}

const BROWSER = "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,*/*;q=0.8";
const SCRIPT = "*/*";
const STYLE = "text/css,*/*;q=0.1";

export default async function () {
    const root = path.join(ß.RUNTIME.temporary, "spa-deep-link-" + process.pid);
    await fs.mkdir(path.join(root, "assets"), { recursive: true });
    await fs.writeFile(path.join(root, "assets", "app.js"), "// built asset\n");
    await fs.writeFile(path.join(root, "index.html"), "<html></html>");
    await fs.writeFile(path.join(root, "favicon.ico"), "");
    await fs.writeFile(path.join(root, "..", "outside-the-root.txt"), "secret");

    const CASES = [
        // The bug. Dotted SPA routes that are not files, navigated to directly.
        { label: "workspace route with a .com in it", uri: "workspace/flexpont.com-project", accept: BROWSER, expect: "index" },
        { label: "workspace route with a .hu in it", uri: "workspace/example.hu-project", accept: BROWSER, expect: "index" },
        { label: "bare host route, dotted", uri: "workspace/fox.hangmaffia.hu", accept: BROWSER, expect: "index" },

        // Undotted routes were never broken and must stay on the SPA.
        { label: "undotted route", uri: "workspace/tasz-project", accept: BROWSER, expect: "index" },
        { label: "site root", uri: "", accept: BROWSER, expect: "index" },
        { label: "transformed entry", uri: "/index.html", accept: BROWSER, expect: "index" },
        { label: "normalized entry", uri: "assets/../index.html", expect: "index" },

        // Real assets must still be served as files, for every client shape.
        { label: "existing asset, script fetch", uri: "assets/app.js", accept: SCRIPT, expect: "file" },
        { label: "existing asset, Fastify wildcard leading slash", uri: "/assets/app.js", accept: SCRIPT, expect: "file", relative: "assets/app.js" },
        { label: "existing asset, no Accept header", uri: "assets/app.js", accept: undefined, expect: "file" },
        { label: "existing dotfile-ish asset at root", uri: "favicon.ico", accept: SCRIPT, expect: "file" },

        // A missing asset must stay a clean 404 rather than becoming HTML.
        { label: "stale hashed asset, script fetch", uri: "assets/app-oldhash.js", accept: SCRIPT, expect: "notfound" },
        { label: "missing stylesheet", uri: "assets/gone.css", accept: STYLE, expect: "notfound" },
        { label: "dotted+missing with no Accept (documented: 404, not SPA)", uri: "workspace/example.hu-project", accept: undefined, expect: "notfound" },

        // Containment: never answer an existence question about a path outside the root. Note
        // the leading-dot cases take the OTHER exit — `indexOf(".") > 0` is false when the dot
        // is at position 0, so "../x" is SPA-routed before containment is ever consulted. That
        // is pre-existing and documented behaviour (/.well-known/... gets the index), and it is
        // safe: the file is not served either way. The real containment test is a traversal
        // whose first dot is not at position 0.
        { label: "traversal, dot at position 0, never reaches the file branch", uri: "../outside-the-root.txt", accept: SCRIPT, expect: "index" },
        { label: "traversal out of the root, subresource shape", uri: "assets/../../outside-the-root.txt", accept: SCRIPT, expect: "notfound" },
        { label: "traversal out of the root, navigation shape", uri: "assets/../../outside-the-root.txt", accept: BROWSER, expect: "index" },

        // A directory is not a file.
        { label: "directory that exists", uri: "assets", accept: BROWSER, expect: "index" },

        // The documented bypass still wins over everything.
        { label: "useDefaultIndex bypasses the file path", uri: "assets/app.js", accept: SCRIPT, useDefaultIndex: true, expect: "index" },
    ];

    try {
        for (const testCase of CASES) {
            const got = await resolveTarget({
                root,
                uri: testCase.uri,
                accept: testCase.accept,
                useDefaultIndex: testCase.useDefaultIndex,
            });
            assert(got === testCase.expect, `${testCase.label}: expected ${testCase.expect}, got ${got} (uri ${JSON.stringify(testCase.uri)})`);
            if (testCase.relative !== undefined) assert(relativeUri(testCase.uri) === testCase.relative, `${testCase.label}: sendFile path must be ${JSON.stringify(testCase.relative)}, got ${JSON.stringify(relativeUri(testCase.uri))}`);
        }
    } finally {
        await fs.rm(root, { recursive: true, force: true });
        await fs.rm(path.join(root, "..", "outside-the-root.txt"), { force: true });
    }
}
