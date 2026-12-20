// @DOC Preloads the index cache from disk at boot, before fastify listens
export default async function () {
    // Threads without a declared build (e.g. mcp) never receive index:init
    // either — their catch-all deterministically serves the no-index page.
    if (!ß.thread().roles?.servers?.build) return;

    // Bootstep 4900 — after module init (all index transforms registered),
    // before fastify starts listening (5000). Threads that fork after the
    // builder finished (dependency-gated threads waiting for worker) miss
    // the index:init IPC and would otherwise serve the no-index page until
    // the next rebuild.
    this.bootstep(4900).register(async () => {
        const loaded = await this.store.index.initFromDisk();
        if (loaded.length) this.msg("index cache preloaded from disk:", loaded.join(", "));
    });
}
