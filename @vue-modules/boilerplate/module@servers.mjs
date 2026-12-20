// @DOC Registers instance settings after module configuration and before the index cache loads at 4900.
export default function () {
    const transform = this.impose(this.ingress(ß.module.index).store.index.transform);
    const build = ß.thread().roles.servers.build;
    if (build) this.bootstep(4800).register(async () => transform(await this.run.runtimeTransform(build)));
}
