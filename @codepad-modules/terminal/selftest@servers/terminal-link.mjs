// @DOC Unit test for vue/terminalLink.mjs — verifies OSC-8 link allowlisting, confirm policy, and file:// to Codepad URL mapping.
import { resolveTerminalLink } from "../vue/terminalLink.mjs";

function assertEq(actual, expected, label) {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a !== e) {
        throw new Error(`terminal-link: ${label}: expected ${e}, got ${a}`);
    }
}

export default async function () {
    const origin = "https://codepad.example.org:9001";

    // Same-origin http(s) links open without confirmation; foreign http(s) hosts require confirmation.
    assertEq(
        resolveTerminalLink(`${origin}/srv/demo-project/a.mjs?line=12`, origin),
        { url: `${origin}/srv/demo-project/a.mjs?line=12`, confirm: false },
        "same-origin https opens directly",
    );
    assertEq(
        resolveTerminalLink("https://example.com/a?b=1#c", origin),
        { url: "https://example.com/a?b=1#c", confirm: true },
        "foreign https requires confirm",
    );
    assertEq(
        resolveTerminalLink("http://localhost:8080/test", origin),
        { url: "http://localhost:8080/test", confirm: true },
        "foreign http requires confirm",
    );
    assertEq(
        resolveTerminalLink("https://example.com/a", ""),
        { url: "https://example.com/a", confirm: true },
        "https with missing origin requires confirm",
    );

    // Accepted /srv/<name>-project file:// links map to origin + path + optional ?line=N without confirmation.
    assertEq(
        resolveTerminalLink("file:///srv/demo-project/D250-database-modules/assets/documents/assets.collections/containers.mjs#L148", origin),
        { url: `${origin}/srv/demo-project/D250-database-modules/assets/documents/assets.collections/containers.mjs?line=148`, confirm: false },
        "file:// with #L148",
    );
    assertEq(
        resolveTerminalLink("file:///srv/demo-project/a/b.mjs#L10-L25", origin),
        { url: `${origin}/srv/demo-project/a/b.mjs?line=10`, confirm: false },
        "file:// with #L10-L25 range",
    );
    assertEq(
        resolveTerminalLink("file:///srv/v4-devel-project/DEMO.mjs?line=42", origin),
        { url: `${origin}/srv/v4-devel-project/DEMO.mjs?line=42`, confirm: false },
        "file:// with ?line=42",
    );
    assertEq(
        resolveTerminalLink("file:///srv/codepad4-project/@codepad-modules/terminal/vue/Terminal.vue:161", origin),
        { url: `${origin}/srv/codepad4-project/@codepad-modules/terminal/vue/Terminal.vue?line=161`, confirm: false },
        "file:// with :161 suffix",
    );
    assertEq(
        resolveTerminalLink("file://localhost/srv/demo-project/README.md", origin),
        { url: `${origin}/srv/demo-project/README.md`, confirm: false },
        "file://localhost without line",
    );
    assertEq(
        resolveTerminalLink("file:///srv/demo-project/dir/my%20file.mjs#L7", origin + "/"),
        { url: `${origin}/srv/demo-project/dir/my%20file.mjs?line=7`, confirm: false },
        "file:// with encoded space and trailing slash on origin",
    );
    assertEq(
        resolveTerminalLink("file:///srv/demo-project/a%23b.mjs#L3", origin),
        { url: `${origin}/srv/demo-project/a%23b.mjs?line=3`, confirm: false },
        "file:// with encoded # in filename keeps %23",
    );
    assertEq(
        resolveTerminalLink("file:///srv/demo-project/a%3Fb.mjs?line=5", origin),
        { url: `${origin}/srv/demo-project/a%3Fb.mjs?line=5`, confirm: false },
        "file:// with encoded ? in filename keeps %3F",
    );

    // Rejected paths outside /srv/<name>-project.
    assertEq(resolveTerminalLink("file:///srv/v4-devel/DEMO.mjs#L1", origin), null, "non -project /srv path rejected");
    assertEq(resolveTerminalLink("file:///etc/passwd", origin), null, "/etc/passwd rejected");
    assertEq(resolveTerminalLink("file:///srv/-project/foo.mjs", origin), null, "empty project name rejected");
    assertEq(resolveTerminalLink("file:///srv/.hidden-project/foo.mjs", origin), null, "dot-prefixed project name rejected");
    assertEq(resolveTerminalLink("file:///srv/demo-project/../../etc/passwd", origin), null, "path traversal rejected");
    assertEq(resolveTerminalLink("file:///srv/demo-project/%2e%2e/%2e%2e/etc/passwd", origin), null, "encoded path traversal rejected");
    assertEq(resolveTerminalLink("file://evil.example/srv/demo-project/a.mjs", origin), null, "remote file:// host rejected");

    // Rejected non-http/non-file protocols and malformed inputs.
    assertEq(resolveTerminalLink("javascript:alert(1)", origin), null, "javascript: rejected");
    assertEq(resolveTerminalLink("data:text/html,<script>alert(1)</script>", origin), null, "data: rejected");
    assertEq(resolveTerminalLink("vscode://file/srv/demo-project/a.mjs", origin), null, "vscode: rejected");
    assertEq(resolveTerminalLink("", origin), null, "empty string rejected");
    assertEq(resolveTerminalLink("not a url", origin), null, "invalid url rejected");
    assertEq(resolveTerminalLink("file:///srv/demo-project/a.mjs", ""), null, "missing origin rejected");
}
