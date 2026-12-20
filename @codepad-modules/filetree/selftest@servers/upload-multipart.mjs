// @DOC Regression test for /upload with REAL multipart bodies: the route used to collect the file streams
// and write them only after `request.parts()` finished, which the parser never does while a file stream is
// unread — so every upload hung (issue 2026-11-03, "a PDF with a space in its name did not upload"). Also
// pins the single-file destination rule (folder, or a selected file's folder; never a stray directory),
// exact space/accented filenames with identical bytes, and confinement.
//
// The real route hook runs on a fresh Fastify from the fastify module (`run.createInjectable`, multipart
// registered exactly as on the servers thread) and is driven by `inject()` — no listener, no session/CSRF
// hooks. Safe on a live thread: a randomized mkdtemp workspace root and a stub context; the Files store is a
// recorder, and `Workspaces.read` hands the route the REAL state, so its one broadcast repeats what clients
// already have.
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createHash, randomBytes } from "node:crypto";
import routeHook from "../hooks@servers/route.upload.mjs";

function assert(condition, message) {
    if (!condition) throw new Error("upload-multipart: " + message);
}

const sha = (buffer) => createHash("sha256").update(buffer).digest("hex");
const exists = (p) => fs.lstat(p).then(() => true, () => false);

// Serialize the form the way a browser does (Node's undici FormData encoder), so filenames with spaces and
// accents arrive in exactly the bytes the dialog sends.
async function multipart(fields, files) {
    const form = new FormData();
    for (const [name, value] of Object.entries(fields)) form.append(name, value);
    for (const { name, bytes } of files) form.append("files", new Blob([bytes], { type: "application/pdf" }), name);
    const request = new Request("http://localhost/upload", { method: "POST", body: form });
    return { payload: Buffer.from(await request.arrayBuffer()), headers: { "content-type": request.headers.get("content-type") } };
}

const DEADLINE_MS = 10000;

export default async function () {
    const realWorkspaces = this.Workspaces;
    const base = await fs.mkdtemp(path.join(os.tmpdir(), "cp-upload-"));
    const app = await this.ingress.ontest.extra(ß.module.fastify).run.createInjectable();
    try {
        const root = path.join(base, "ws");
        await fs.mkdir(path.join(root, "sub"), { recursive: true });
        await fs.writeFile(path.join(root, "sub", "existing.txt"), "keep");

        const created = [];
        const ctx = {
            Workspaces: {
                at: (name) => (name === "ws" ? { root: () => root, project: () => "selftest-upload" } : { root: () => undefined, project: () => undefined }),
                read: () => realWorkspaces.read(),
            },
            Files: { createFile: async (entry) => { created.push(entry); } },
            Projects: { activeRoots: () => [] },
            log() {},
            ntc() {},
            error() {},
        };
        await routeHook.call(ctx, { fastify: app });
        await app.ready();

        const upload = async (label, { workspace = "ws", destination, isFolder = "false", files }) => {
            const { payload, headers } = await multipart({ workspace, destination, isFolder }, files);
            let timer;
            const stalled = new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error(`upload-multipart: ${label}: no reply within ${DEADLINE_MS} ms (multipart stream not consumed?)`)), DEADLINE_MS);
            });
            try {
                const response = await Promise.race([app.inject({ method: "POST", url: "/upload", payload, headers }), stalled]);
                return { status: response.statusCode, body: response.json() };
            } finally {
                clearTimeout(timer);
            }
        };

        const small = randomBytes(2 * 1024);
        const large = randomBytes(300 * 1024); // > 64 KiB, < the default 1 MiB body limit

        // AC1: small and >64 KiB, a space in the name, into the workspace root and into a folder.
        let r = await upload("small to root", { destination: root + "/", files: [{ name: "Test document.pdf", bytes: small }] });
        assert(r.status === 200 && r.body.success === true, "smallToRoot " + JSON.stringify(r));
        assert(sha(await fs.readFile(path.join(root, "Test document.pdf"))) === sha(small), "smallToRootBytes");
        assert(created.some((c) => c.filename === "Test document.pdf" && c.directory === root), "smallToRootRegistered " + JSON.stringify(created));

        r = await upload("large to folder", { destination: path.join(root, "sub"), files: [{ name: "Test document.pdf", bytes: large }] });
        assert(r.status === 200 && r.body.success === true, "largeToFolder " + JSON.stringify(r));
        assert(sha(await fs.readFile(path.join(root, "sub", "Test document.pdf"))) === sha(large), "largeToFolderBytes");

        // AC2: accented name, exact bytes and name.
        const accented = "Teszt dokumentum árvíztűrő.pdf";
        r = await upload("accented", { destination: root + "/", files: [{ name: accented, bytes: small }] });
        assert(r.status === 200 && r.body.success === true, "accented " + JSON.stringify(r));
        assert((await fs.readdir(root)).includes(accented), "accentedExactName " + JSON.stringify(await fs.readdir(root)));
        assert(sha(await fs.readFile(path.join(root, accented))) === sha(small), "accentedBytes");

        // AC3: a selected file means its folder; the file is untouched and no directory replaces it.
        r = await upload("file destination", { destination: path.join(root, "sub", "existing.txt"), files: [{ name: "sibling.pdf", bytes: small }] });
        assert(r.status === 200 && r.body.success === true, "fileDestination " + JSON.stringify(r));
        assert(sha(await fs.readFile(path.join(root, "sub", "sibling.pdf"))) === sha(small), "fileDestinationLandsInParent");
        assert((await fs.readFile(path.join(root, "sub", "existing.txt"), "utf8")) === "keep", "fileDestinationUntouched");

        // AC3: a destination that does not exist is refused, and nothing is created for it.
        r = await upload("missing destination", { destination: path.join(root, "nope"), files: [{ name: "x.pdf", bytes: large }] });
        assert(r.status === 400 && r.body.success === false && /does not exist/.test(r.body.error), "missingDestination " + JSON.stringify(r));
        assert(!(await exists(path.join(root, "nope"))), "missingDestinationNoStrayDir");

        // Overwrite on success is unchanged: same name again, new bytes win.
        const replacement = randomBytes(4 * 1024);
        r = await upload("overwrite", { destination: root + "/", files: [{ name: "Test document.pdf", bytes: replacement }] });
        assert(r.status === 200 && r.body.success === true, "overwrite " + JSON.stringify(r));
        assert(sha(await fs.readFile(path.join(root, "Test document.pdf"))) === sha(replacement), "overwriteBytes");

        // A refused upload never destroys an existing file (audit: the old cleanup deleted a read-only original).
        // Permission bits do not bind root, so this case only means something for an unprivileged thread.
        if (process.getuid?.() !== 0) {
            await fs.writeFile(path.join(root, "readonly.pdf"), "valuable existing bytes");
            await fs.chmod(path.join(root, "readonly.pdf"), 0o444);
            r = await upload("read-only original", { destination: root + "/", files: [{ name: "readonly.pdf", bytes: small }] });
            assert(r.status === 400 && r.body.success === false, "readOnlyRefused " + JSON.stringify(r));
            assert((await fs.readFile(path.join(root, "readonly.pdf"), "utf8")) === "valuable existing bytes", "readOnlyOriginalIntact");
        }

        // A file cut at the multipart size limit is refused ("File too large") and never published: the existing
        // file of that name stays intact and no temp file is left. Captured in case anything is reported.
        await fs.writeFile(path.join(root, "keep.pdf"), "original keep bytes");
        const limited = await this.ingress.ontest.extra(ß.module.fastify).run.createInjectable({ bodyLimit: 64 * 1024 });
        try {
            await routeHook.call(ctx, { fastify: limited });
            await limited.ready();
            const { payload, headers } = await multipart({ workspace: "ws", destination: root + "/", isFolder: "false" }, [{ name: "keep.pdf", bytes: large }]);
            let failed;
            await ß.selftest.captureErrors(async () => {
                failed = await limited.inject({ method: "POST", url: "/upload", payload, headers });
            });
            assert(failed.statusCode === 400 && /too large/i.test(failed.json().error), "oversizedRefused " + failed.statusCode + " " + failed.body);
        } finally {
            await Promise.race([limited.close(), new Promise((resolve) => setTimeout(resolve, 2000).unref())]);
        }
        assert((await fs.readFile(path.join(root, "keep.pdf"), "utf8")) === "original keep bytes", "failedWriteOriginalIntact");
        const leftovers = (await fs.readdir(root, { recursive: true })).filter((name) => name.includes(".upload-"));
        assert(leftovers.length === 0, "noTempLeftovers " + JSON.stringify(leftovers));

        // A valid name near the 255-byte component limit uploads under its exact name (the temp name is short).
        const longName = "Test " + "a".repeat(215) + ".pdf";
        r = await upload("long name", { destination: root + "/", files: [{ name: longName, bytes: small }] });
        assert(r.status === 200 && r.body.success === true, "longName " + JSON.stringify(r));
        assert(sha(await fs.readFile(path.join(root, longName))) === sha(small), "longNameBytes");

        // AC2: confinement still applies — traversal destination, absolute outside path, unknown workspace.
        for (const [label, fields] of [
            ["traversal", { destination: "../outside" }],
            ["absolute outside", { destination: base }],
            ["unknown workspace", { workspace: "nope", destination: root + "/" }],
        ]) {
            r = await upload(label, { ...fields, files: [{ name: "escape.pdf", bytes: large }] });
            assert(r.status === 400 && r.body.success === false, label + " " + JSON.stringify(r));
        }
        assert(JSON.stringify((await fs.readdir(base)).sort()) === JSON.stringify(["ws"]), "nothingOutsideRoot " + JSON.stringify(await fs.readdir(base)));
        assert(!(await exists(path.join(root, "escape.pdf"))), "rejectedNotWritten");
    } finally {
        // Bounded: on a regressed route a stalled inject must not keep the test from cleaning up.
        await Promise.race([app.close(), new Promise((resolve) => setTimeout(resolve, 2000).unref())]);
        await fs.rm(base, { recursive: true, force: true });
    }
}
