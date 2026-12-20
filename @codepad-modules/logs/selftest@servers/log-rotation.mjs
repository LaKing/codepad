// @DOC Regression: log readers follow current symlink rotation, appends, truncation and legacy adoption.
/* global ß */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import read, { add, remove } from "../store@servers/Logs.mjs";

export default async function () {
    const project = "log-rotation-" + randomUUID();
    await fs.mkdir(ß.RUNTIME.temporary, { recursive: true });
    const root = await fs.mkdtemp(path.join(ß.RUNTIME.temporary, "logs-"));
    const self = { run: { tail: async ({ filePath }) => {
        try { return { content: await fs.readFile(filePath, "utf8") }; }
        catch (error) {
            if (error.code !== "ENOENT") throw error;
            return { content: "" };
        }
    } } };
    async function expect(content) {
        const deadline = Date.now() + 6000;
        while ((await read({ project }))[project] !== content && Date.now() < deadline) {
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
        assert.equal((await read({ project }))[project], content);
    }
    try {
        await fs.mkdir(path.join(root, "var"));
        await fs.writeFile(path.join(root, "var/project.log"), "legacy");
        await add.call(self, { project, root });
        await expect("legacy");
        for (const name of ["one", "two"]) {
            await fs.mkdir(path.join(root, "runtime/log", name), { recursive: true });
            await fs.writeFile(path.join(root, "runtime/log", name, "project.log"), name);
        }
        await fs.symlink("one", path.join(root, "runtime/log/current"));
        await fs.symlink("runtime/log/current/project.log", path.join(root, "project.log"));
        await expect("one");
        await fs.symlink("two", path.join(root, "runtime/log/next"));
        await fs.rename(path.join(root, "runtime/log/next"), path.join(root, "runtime/log/current"));
        await expect("two");
        await fs.appendFile(path.join(root, "project.log"), " appended");
        await expect("two appended");
        await fs.writeFile(path.join(root, "project.log"), "");
        await expect("");
        await fs.unlink(path.join(root, "runtime/log/two/project.log"));
        await expect("legacy");
        await fs.writeFile(path.join(root, "runtime/log/two/project.log"), "recreated");
        await expect("recreated");
        await add.call(self, { project, root });
        await expect("recreated");
    } finally {
        remove({ project });
        await fs.rm(root, { recursive: true, force: true });
    }
}
