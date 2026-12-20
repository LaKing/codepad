// @DOC projectLoaded hook subscriber - starts log monitoring for a loaded project.
// Inverts the former projects->logs edge (projects fires ß.hooks.projectLoaded) so the
// {workspaces, projects, logs} dependency cycle stays broken (closed-namespace pyramid).
export default async function ({ project, root }) {
    await this.store.Logs.add({ project, root });
}
