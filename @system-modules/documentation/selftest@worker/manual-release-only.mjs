// @DOC Selftest: a normal boot extracts and writes no manual; the servers hooks only read the stored one and count only a regular file.
//
// Mechanism: the boot half observes the real boot on this worker, the only thread that loads extractManual
// (run@worker/): store/manualExtractions.mjs counts every extractManual call since the thread started, and must read 0;
// a manual file written during this run (mtime after the run's startup.json) also fails it. The hooks half runs the three
// servers hooks (route, navigation, search) with a stand-in fastify/reply and a context whose manualDirectory is a
// scratch directory and whose run.extractManual fails the test when called. The release writer is manual-build.mjs.
import { promises as fs } from "node:fs";
import path from "node:path";
import manualRoute from "../hooks@servers/route.manual.mjs";
import manualNavigation from "../hooks@servers/navigation.manual.mjs";
import manualSearch from "../hooks@servers/search.manual.mjs";
import { manualDirectory, manualFile } from "../include/manualStore.mjs";

function assert(condition, message) {
    if (!condition) throw new Error("manual-release-only: " + message);
}

async function call(handler, loggedIn) {
    const sent = { status: 200 };
    const reply = {
        code: (status) => ((sent.status = status), reply),
        type: (type) => ((sent.type = type), reply),
        redirect: (url) => ((sent.redirect = url), reply),
        send: (body) => ((sent.body = body), reply),
    };
    await handler({ session: loggedIn ? { user_id: "manual-release-only" } : {} }, reply);
    return sent;
}

async function bootWroteNoManual(extractions) {
    assert(extractions === 0, "the manual was extracted " + extractions + " time(s) on this worker since it booted");
    const { started } = JSON.parse(await fs.readFile(path.join(ß.RUN_LOG, "startup.json"), "utf8"));
    const since = Date.parse(started);
    assert(Number.isFinite(since), "unreadable run start: " + started);
    for (const lang of Object.keys(ß.LANGUAGES)) {
        const stat = await fs.stat(manualFile(manualDirectory(), lang)).catch((error) => (error.code === "ENOENT" ? null : Promise.reject(error)));
        assert(stat === null || stat.mtimeMs < since, `the ${lang} manual was written during this boot (${stat?.mtime.toISOString()}, run started ${started})`);
    }
}

async function hooksNeverExtract(directory) {
    const langs = Object.keys(ß.LANGUAGES);
    const errors = [];
    const context = {
        manualDirectory: directory,
        error: (message) => errors.push(message),
        run: {
            extractManual: () => {
                throw new Error("manual-release-only: a servers hook called extractManual");
            },
        },
    };
    const routes = new Map();
    await manualRoute.call(context, { fastify: { get: (url, handler) => routes.set(url, handler) } });
    for (const lang of langs) assert(routes.has("/manual-" + lang + ".html"), "missing route for " + lang);
    const lang = langs[0];
    const route = routes.get("/manual-" + lang + ".html");

    const port = ß.PUBLIC_PORT === 443 ? "" : ":" + ß.PUBLIC_PORT;
    const anonymous = await call(route, false);
    assert(anonymous.status === 307 && anonymous.redirect === `https://login.${ß.HOSTNAME}${port}`, "an anonymous request must be redirected to login");

    // Nothing stored: 404 with one plain line, no link, no search hits.
    const missing = await call(route, true);
    assert(missing.status === 404 && missing.type === "text/plain", "a missing manual must answer 404 text/plain, got " + missing.status);
    assert(/full production release/.test(missing.body) && !missing.body.includes("\n"), "unexpected 404 body: " + missing.body);
    const noLink = await manualNavigation.call(context, { user_id: "manual-release-only", lang });
    assert(!noLink.manual, "the navigation link must be hidden while no manual is stored");
    const noHits = await manualSearch.call(context, { searchterm: "" });
    assert(!noHits.manual, "search must return no manual hits while no manual is stored");

    // A stored manual for one language: served as is, linked, and the only language with search hits.
    const html = "<p>stored " + lang + "</p>";
    await fs.mkdir(path.dirname(manualFile(directory, lang)), { recursive: true });
    await fs.writeFile(manualFile(directory, lang), html);
    const served = await call(route, true);
    assert(served.status === 200 && served.type === "text/html" && served.body === html, "the stored manual must be served, got " + served.status);
    const link = await manualNavigation.call(context, { user_id: "manual-release-only", lang });
    assert(link.manual?.link === "https://" + ß.HOSTNAME + port + "/manual-" + lang + ".html", "the navigation link must appear with a stored manual");
    const hits = await manualSearch.call(context, { searchterm: "" });
    const items = hits.manual?.items || [];
    assert(
        items.every((item) => item.link === "/manual-" + lang + ".html"),
        "search hits must link only to a stored manual: " + JSON.stringify(items),
    );
    const { repository, collection } = ß.ModuleManager.getModuleContext("documentation");
    const source = path.join(repository, collection, "documentation", "manual." + lang + ".md");
    const hasSource = await fs.access(source).then(
        () => true,
        () => false,
    );
    assert(!hasSource || items.length > 0, "a stored manual with a manual." + lang + ".md source must be searchable");
    assert(errors.length === 0, "unexpected route report: " + errors.join("; "));
}

// A directory, a self-referencing symlink or an unreadable file where the HTML belongs is no stored manual: no link, no hits, the plain 404,
// no report and nothing thrown.
async function nonFileIsNoManual(directory, kind) {
    const lang = Object.keys(ß.LANGUAGES)[0];
    const errors = [];
    const context = { manualDirectory: directory, error: (message) => errors.push(message), run: {} };
    const file = manualFile(directory, lang);
    await fs.mkdir(path.dirname(file), { recursive: true });
    if (kind === "directory") await fs.mkdir(file);
    else if (kind === "symlink loop") await fs.symlink(path.basename(file), file);
    else await fs.writeFile(file, "<p>unreadable</p>", { mode: 0o000 });
    const routes = new Map();
    await manualRoute.call(context, { fastify: { get: (url, handler) => routes.set(url, handler) } });
    const answer = await call(routes.get("/manual-" + lang + ".html"), true);
    assert(answer.status === 404 && /full production release/.test(answer.body), "a " + kind + " at the manual path must answer the plain 404, got " + answer.status);
    assert(!(await manualNavigation.call(context, { lang })).manual, "a " + kind + " at the manual path must not show the navigation link");
    assert(!(await manualSearch.call(context, { searchterm: "" })).manual, "a " + kind + " at the manual path must not give search hits");
    assert(errors.length === 0, "unexpected route report: " + errors.join("; "));
}

export default async function () {
    await bootWroteNoManual(this.store.manualExtractions.count());
    const temporary = path.join(ß.CWD, "runtime", "temporary");
    await fs.mkdir(temporary, { recursive: true });
    const root = await fs.mkdtemp(path.join(temporary, "manual-release-only-"));
    try {
        await hooksNeverExtract(path.join(root, "hooks"));
        await nonFileIsNoManual(path.join(root, "directory"), "directory");
        await nonFileIsNoManual(path.join(root, "loop"), "symlink loop");
        // Pitfall: root reads a mode-000 file anyway, so the case means nothing there (the tester runs as the instance user).
        if (process.getuid?.() !== 0) await nonFileIsNoManual(path.join(root, "unreadable"), "unreadable file");
    } finally {
        await fs.rm(root, { recursive: true, force: true });
    }
}
