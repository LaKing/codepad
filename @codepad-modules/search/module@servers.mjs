// @DOC Module definition for search - exposes Workspaces store and pad write for search/replace operations
export default function () {
    return {
        Workspaces: this.impose(this.ingress(ß.module.workspaces).store.Workspaces),
        write: this.impose(this.ingress(ß.module.pad).run.write),
        store: { Pads: this.impose(this.ingress(ß.module.pad).store.Pads) },
    };
}
