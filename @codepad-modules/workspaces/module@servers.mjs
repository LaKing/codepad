// @DOC Module definition for workspaces - exposes Projects and Files stores for workspace management
export default function () {
    return {
        Projects: this.impose(this.ingress(ß.module.projects).store.Projects),
        Files: this.impose(this.ingress(ß.module.files).store.Files),
        Logs: this.impose(this.ingress(ß.module.logs).store.Logs),
    };
}
