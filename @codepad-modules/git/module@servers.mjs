// @DOC Module definition for git - exposes Workspaces, Files, Pads stores and pad write for git operations
export default function () {
    return {
        Workspaces: this.impose(this.ingress(ß.module.workspaces).store.Workspaces),
        Files: this.impose(this.ingress(ß.module.files).store.Files),
        Pads: this.impose(this.ingress(ß.module.pad).store.Pads),
        write: this.impose(this.ingress(ß.module.pad).run.write),
    };
}
