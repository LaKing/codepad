// @DOC Selftest: every thread's logging_prefix is unique and present — a shared glyph makes every log line it stamps unattributable.
export default async function () {
    const seen = new Map();

    for (const name of ß.thread.list()) {
        const prefix = ß.thread(name)?.logging_prefix;

        if (typeof prefix !== "string" || prefix.length === 0)
            throw new Error("thread " + name + " has no logging_prefix — its log lines carry no thread identity");

        const owner = seen.get(prefix);
        if (owner !== undefined)
            throw new Error(
                "logging_prefix " + prefix + " is claimed by both '" + owner + "' and '" + name +
                    "' — every line either stamps is unattributable. Give one of them a free glyph in its threads.mjs.",
            );

        seen.set(prefix, name);
    }
}
