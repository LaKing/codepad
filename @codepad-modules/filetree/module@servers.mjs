// @DOC Module definition for filetree - exposes Workspaces store, Files store, Projects store and pad write for file operations
export default function () {
    return {
        // Projects: the filesystem guard confines against the workspace root AND every other
        // ACTIVE project root, matching the policy pad read/write already applies — a legitimate
        // cross-project symlink stays usable while /etc, /home and friends do not.
        Projects: this.impose(this.ingress(ß.module.projects).store.Projects),
        Workspaces: this.impose(this.ingress(ß.module.workspaces).store.Workspaces),
        Files: this.impose(this.ingress(ß.module.files).store.Files),
        write: this.impose(this.ingress(ß.module.pad).run.write),
    };
}
