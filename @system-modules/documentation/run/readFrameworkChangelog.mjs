// @DOC Reads the framework changelog directory as one newest-first text; returns { text } or { error }, "" text when the directory is missing.
import path from "node:path";
import { readChangelog } from "../include/changelogText.mjs";

// Mechanism: the reader of hooks@servers/route.changelog.mjs, reached as this.run.readFrameworkChangelog so the route
// reads through its module context; selftest@worker/lazy-routes.mjs counts the reads of the real hook that way. `directory` exists for that selftest's fixture.
// Decision: a read error is returned as a value, never thrown. The run loader reports every throw with đ before
// rethrowing (@boilerplate-loaders/run/module.mjs), and the route reports a failed read itself, once, with its own
// message; a throw would report it twice.
export default async function ({ directory = path.join(ß.RUNTIME.frameworkDocumentation, "changelog") } = {}) {
    try {
        return { text: await readChangelog(directory) };
    } catch (error) {
        return { error };
    }
}
