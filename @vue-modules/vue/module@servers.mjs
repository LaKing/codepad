// @DOC Vue module loads components for builds

export default async function () {
    const builds = [
        ...new Set(
            ß.thread
                .list()
                .map((i) => ß.thread(i))
                .filter((o) => o.roles?.servers?.build)
                .map((o) => o.roles.servers.build),
        ),
    ];

    this.bootstep(4100).register(async () => {
        return this.store.VueComponents.loadVueComponents({ builds });
    });
}
