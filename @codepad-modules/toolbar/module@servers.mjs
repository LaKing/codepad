// @DOC Module definition for toolbar - exposes Workspaces store for toolbar action context
export default function () {
    return {
        Workspaces: this.impose(this.ingress(ß.module.workspaces).store.Workspaces),
        Files: this.impose(this.ingress(ß.module.files).store.Files),
        Projects: this.impose(this.ingress(ß.module.projects).store.Projects),
    };
}
