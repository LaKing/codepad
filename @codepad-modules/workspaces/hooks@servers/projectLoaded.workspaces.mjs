// @DOC projectLoaded hook subscriber - registers a loaded project as a workspace.
// Inverts the former projects->workspaces edge (projects fires ß.hooks.projectLoaded) so the
// {workspaces, projects, logs} dependency cycle stays broken (closed-namespace pyramid).
export default async function ({ project, root }) {
    // `overwrite: false` — this now fires at runtime too (a *-project directory created after boot),
    // and the project name can collide with a workspace someone already created and is working in.
    // Registering the default workspace must be idempotent, never a reset of live shared state.
    await this.store.Workspaces.add(project, { project, root, overwrite: false });
}
