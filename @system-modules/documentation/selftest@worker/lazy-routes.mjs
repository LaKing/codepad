// @DOC Selftest: the changelog route reads nothing at registration, reads once on the first logged-in request, and retries after a failure.
//
// Mechanism: the hook is driven with a stand-in fastify that records routes and a stand-in reply that records what
// was sent; no socket, no servers thread. The hook's real default export (what the hooks loader calls at boot) runs
// with a context whose run.readFrameworkChangelog counts calls into the module's real, loader-wrapped reader over a
// fixture directory, so an eager read at registration fails the test. The manual route is selftest@worker/manual-release-only.mjs.
import { promises as fs } from "node:fs";
import path from "node:path";
import changelogRoute from "../hooks@servers/route.changelog.mjs";
import { readChangelog } from "../include/changelogText.mjs";

function assert(condition, message) {
    if (!condition) throw new Error("lazy-routes: " + message);
}

function standInFastify() {
    const routes = new Map();
    return { routes, get: (url, handler) => routes.set(url, handler) };
}

async function call(handler, loggedIn) {
    const sent = { status: 200, headers: {} };
    const reply = {
        code: (status) => ((sent.status = status), reply),
        type: (type) => ((sent.type = type), reply),
        header: (name, value) => ((sent.headers[name] = value), reply),
        redirect: (url) => ((sent.redirect = url), reply),
        send: (body) => ((sent.body = body), reply),
    };
    await handler({ session: loggedIn ? { user_id: "lazy-routes" } : {} }, reply);
    return sent;
}

// `read` is the module's real this.run.readFrameworkChangelog, wrapped by the run loader: a thrown read would reach the
// loader's đ and report the failure twice, so the reader must answer a real read error as a value.
async function changelogCase(read, directory) {
    const errors = [];
    let reads = 0;
    const context = {
        error: (message) => errors.push(message),
        run: { readFrameworkChangelog: () => (reads++, read({ directory })) },
    };
    const fastify = standInFastify();
    await changelogRoute.call(context, { fastify });
    assert(reads === 0, "the changelog was read at registration");
    const route = fastify.routes.get("/changelog.txt");
    assert(route, "missing /changelog.txt route");
    const anonymous = await call(route, false);
    assert(anonymous.status === 307 && reads === 0, "an anonymous request must be redirected before any read");

    // A file where the directory belongs: readdir fails with ENOTDIR, a real read error, not a missing directory.
    await fs.writeFile(directory, "not a directory");
    const answer = await read({ directory });
    assert(answer.error?.code === "ENOTDIR", "the reader must return a read error as a value, got " + JSON.stringify(answer));
    const failed = await Promise.all([call(route, true), call(route, true)]);
    assert(failed.every((r) => r.status === 500) && reads === 1, "concurrent requests must share one failed read and answer 500");
    assert(errors.length === 1 && errors[0].startsWith("The framework changelog could not be read: "), "a failed read must be reported once: " + JSON.stringify(errors));

    await fs.rm(directory);
    await fs.mkdir(path.join(directory, "2026-12-01"), { recursive: true });
    await fs.writeFile(path.join(directory, "2026-12-01", "20261201T000000Z-lazyroutes.txt"), "entry\n");
    const ok = await call(route, true);
    assert(reads === 2 && errors.length === 1, "the next request must retry the read, got " + reads + " reads");
    assert(ok.status === 200 && ok.type === "text/plain" && ok.headers["Cache-Control"] === "no-cache", "unexpected changelog headers");
    const text = await readChangelog(directory);
    assert(text.includes("entry") && ok.body === "Project " + ß.NAME + " version " + ß.BUILD_VERSION + "\n\n" + text, "unexpected changelog body");
    await call(route, true);
    assert(reads === 2, "a read changelog must be kept");
}

export default async function () {
    const temporary = path.join(ß.CWD, "runtime", "temporary");
    await fs.mkdir(temporary, { recursive: true });
    const root = await fs.mkdtemp(path.join(temporary, "lazy-routes-"));
    try {
        await changelogCase(this.run.readFrameworkChangelog, path.join(root, "changelog"));
    } finally {
        await fs.rm(root, { recursive: true, force: true });
    }
}
