// @DOC Module definition for projects - loads project directories and initializes file watchers, workspaces, and logs
// Projects are loaded from ß.PROJECTS config or auto-discovered from PROJECTSDIR (*-project directories)
// Exposes `loader` on the module context so the Projects store can start a watcher for a project
// discovered after boot (see store@servers/Projects.mjs → ensureLoaded/refresh).
export default async function () {
    const loader = this.impose(this.ingress(ß.module.files).run.load);

    // The MCP thread's pad tools deliberately proxy live-state reads and writes to the codepad
    // thread over IPC. A thread can therefore opt out of owning a duplicate project registry,
    // recursive scan and inotify watcher set while still loading the module surface the tools use.
    // The explicit flag is the durable contract. The thread-name check also makes the ownership
    // safe during a hot MCP respawn whose still-running master loaded its thread config earlier.
    if (ß.THREAD === "mcp" || ß.thread().project_index === false) return { loader };

    if (ß.PROJECTS) this.store.Projects.adopt(ß.PROJECTS);
    else await this.store.Projects.load();

    // One code path starts watchers — boot just kicks it off for the first time, and a later
    // `Projects.refresh()` (the home-page refresh / Add Workspace dialog) reuses the same call for
    // whatever has appeared since.
    // strict, split by source (owner decision sq-20a346c3): a ß.PROJECTS project that fails to start
    // its watcher fails the boot step; an auto-discovered directory that fails is a warning and stays
    // retryable by refresh, unless every discovered project failed. No timeoutMs: boot is the one
    // caller that waits for each initial scan without a bound, so a large healthy project is not
    // failed at boot; runtime refresh() is always bounded.
    this.bootstep(2000).register(async () => {
        await this.store.Projects.ensureLoaded({ strict: true });
    });

    return { loader };
}
