// @DOC Check that a directory handle survives renames and refuses replacement links on both host implementations.
import assert from "node:assert/strict";
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { Buffer } from "node:buffer";
import { host } from "../platform/index.mjs";

const files = host.descriptors;
await fs.mkdir("runtime/temporary", { recursive: true, mode: 0o700 });
const work = await fs.mkdtemp(path.resolve("runtime/temporary/field-"));
const entry = path.join(work, "field");
const original = path.join(work, "original");
let dir;
try {
    await fs.mkdir(entry);
    await fs.writeFile(path.join(entry, "file"), "first");
    dir = await fs.open(entry, constants.O_DIRECTORY | constants.O_RDONLY | constants.O_NOFOLLOW);
    assert.equal(await files.openedPath(dir.fd), await fs.realpath(entry));
    assert.deepEqual(await files.names(dir.fd), ["file"]);
    await fs.rename(entry, original);
    await fs.mkdir(entry);
    await fs.writeFile(path.join(entry, "file"), "wrong");
    await fs.symlink(path.join(entry, "file"), path.join(original, "link"));
    assert.equal(await files.openedPath(dir.fd), await fs.realpath(original));
    assert.deepEqual((await files.names(dir.fd)).sort(), ["file", "link"]);
    for (const name of ["link", ".", "..", "a/b", "/absolute", "file\0"]) await assert.rejects(files.openChild(dir.fd, name));
    const file = await files.openChild(dir.fd, "file");
    try {
        assert.equal(await files.openedPath(file.fd), await fs.realpath(path.join(original, "file")));
        assert.equal((await file.stat()).size, 5);
        const buffer = Buffer.alloc(5);
        assert.equal((await file.read(buffer, 0, 5, 0)).bytesRead, 5);
        assert.equal(buffer.toString(), "first");
    } finally {
        await file.close();
    }
    process.stdout.write("Descriptor checks passed on " + process.platform + "\n");
} finally {
    await dir?.close();
    await fs.rm(work, { recursive: true, force: true });
}
