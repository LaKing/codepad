// @DOC Bounded CLI calls for stage-module-selftest.sh. Keep the answers in input order. A failure stops new calls and waits for every client already started.
export async function together(items, jobs, run) {
    const answers = new Array(items.length);
    let next = 0;
    let failure;
    const lane = async (_, number) => {
        while (!failure && next < items.length) {
            const index = next++;
            try {
                answers[index] = await run(items[index], number);
            } catch (error) {
                failure ??= { error };
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(jobs, items.length) }, lane));
    if (failure) throw failure.error;
    return answers;
}

// Only the read-only features probes run together in filter and --tests mode. Wait for the caller to finish
// each thread's requests before yielding another. A process absent at the early probe can start in the meantime:
// ask again at its original turn. A lost reply stays a failure.
export async function* described(threads, jobs, ctx) {
    for (let start = 0; start < threads.length && !ctx.cancelled; start += jobs) {
        const batch = threads.slice(start, start + jobs);
        const states = await together(batch, jobs, (thread) => thread.describe());
        for (const [i, thread] of batch.entries()) {
            if (ctx.cancelled) return;
            const state = i && states[i] === "absent" ? await thread.describe() : states[i];
            if (!ctx.cancelled) yield { thread, state };
        }
    }
}
