// @DOC Selftest: the release's manual build never leaves a partial or removed manual, reports failures through the CLI, and deletes only what it created.
//
// Mechanism: include/manualStore.mjs writeManuals runs over a scratch directory with a stand-in extract (and, for injected
// failures, stand-in io operations), and the real build-manual CLI hook runs with a context whose run.buildManual is that
// writer, so no real extraction happens here and store/manualExtractions.mjs stays at 0 for manual-release-only.mjs.
import { promises as fs } from "node:fs";
import path from "node:path";
import buildManualCommand from "../hooks@worker/clicmd.build-manual.mjs";
import { manualFile, writeManuals } from "../include/manualStore.mjs";

function assert(condition, message) {
    if (!condition) throw new Error("manual-build: " + message);
}

function languages() {
    const langs = Object.keys(ß.LANGUAGES);
    return langs.length > 1 ? langs : [...langs, "zz"];
}

async function temporaries(directory) {
    return (await fs.readdir(directory)).filter((name) => name.endsWith(".tmp"));
}

async function cli(build) {
    return (await buildManualCommand.call({ run: { buildManual: build }, msg: () => {} }, { args: ["build-manual"] }))["build-manual"];
}

// A failed language makes the CLI fail and keeps its stored file; a language published before it is new and complete,
// and the output says the languages are now mixed. A failed rename removes its own temporary file and nothing else.
async function failuresKeepStoredFiles(directory) {
    const langs = languages();
    const [first, failing] = langs;
    await writeManuals({ directory, languages: langs, extract: async (lang) => "previous " + lang });
    const answer = await cli(() =>
        writeManuals({
            directory,
            languages: langs,
            extract: async (lang) => {
                if (lang === failing) throw new Error("fixture failure");
                return "new " + lang;
            },
        }),
    );
    assert(answer instanceof Error && answer.message.includes("manual " + failing + ": FAILED"), "a failed language must fail the CLI naming it");
    assert(answer.message.includes("published one by one"), "a partial failure must say the languages are mixed: " + answer.message);
    assert((await fs.readFile(manualFile(directory, first), "utf8")) === "new " + first, "the published language must be new and complete");
    assert((await fs.readFile(manualFile(directory, failing), "utf8")) === "previous " + failing, "the failed language must keep its stored file");

    const renaming = await cli(() =>
        writeManuals({
            directory,
            languages: langs,
            extract: async (lang) => "renamed " + lang,
            io: { rename: async () => Promise.reject(Object.assign(new Error("fixture rename failure"), { code: "EIO" })) },
        }),
    );
    assert(renaming instanceof Error && renaming.message.includes("fixture rename failure"), "a failed rename must fail the CLI");
    assert((await fs.readFile(manualFile(directory, first), "utf8")) === "new " + first, "a failed rename must leave the stored file untouched");
    assert((await temporaries(directory)).length === 0, "a failed rename must remove its own temporary file: " + (await temporaries(directory)).join(", "));
}

// An exclusive-create collision: another name is tried, the foreign file at the colliding name is left intact.
async function collisionLeavesForeignFile(directory) {
    const [lang] = languages();
    await fs.mkdir(directory, { recursive: true });
    let foreign = null;
    const open = async (file, flags) => {
        if (foreign === null) {
            foreign = file;
            await fs.writeFile(file, "foreign");
        }
        return fs.open(file, flags);
    };
    const result = await writeManuals({ directory, languages: [lang], extract: async () => "<p>mine</p>", io: { open } });
    assert(result.failed.length === 0, "a collision must be retried under another name: " + JSON.stringify(result.failed.map((f) => f.error?.message)));
    assert((await fs.readFile(foreign, "utf8")) === "foreign", "the foreign file at the colliding name must stay intact");
    assert((await fs.readFile(manualFile(directory, lang), "utf8")) === "<p>mine</p>", "the manual must be published under the retried name");
    await fs.rm(foreign);
    assert((await temporaries(directory)).length === 0, "no temporary file of this build may be left behind");
}

// A reader polling during a write only ever sees the complete old file or the complete new one.
async function readersSeeWholeFiles(directory) {
    const [lang] = languages();
    const big = (name) => "<p>" + name + " " + "x".repeat(400000) + "</p>";
    await writeManuals({ directory, languages: [lang], extract: async () => big("old") });
    let done = false;
    const reader = (async () => {
        while (!done) {
            const html = await fs.readFile(manualFile(directory, lang), "utf8");
            assert(html === big("old") || html === big("a") || html === big("b"), "a reader saw a partial manual (" + html.length + " bytes)");
            await new Promise((resolve) => setImmediate(resolve));
        }
    })();
    const results = await Promise.all(["a", "b"].map((name) => writeManuals({ directory, languages: [lang], extract: async () => big(name) })));
    done = true;
    await reader;
    assert(
        results.every((r) => r.failed.length === 0),
        "overlapping writes must both publish",
    );
    const final = await fs.readFile(manualFile(directory, lang), "utf8");
    assert(final === big("a") || final === big("b"), "the stored manual must be one complete write");
    assert((await temporaries(directory)).length === 0, "no temporary file may be left behind");
}

export default async function () {
    const temporary = path.join(ß.CWD, "runtime", "temporary");
    await fs.mkdir(temporary, { recursive: true });
    const root = await fs.mkdtemp(path.join(temporary, "manual-build-"));
    try {
        await failuresKeepStoredFiles(path.join(root, "failure"));
        await collisionLeavesForeignFile(path.join(root, "collision"));
        await readersSeeWholeFiles(path.join(root, "readers"));
    } finally {
        await fs.rm(root, { recursive: true, force: true });
    }
}
