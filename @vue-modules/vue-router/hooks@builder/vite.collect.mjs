// @DOC Collects Vue router components during build
export default async function ({ build, buildname, root, overlayDir }) {
    if (!build) return {};
    await this.run.collect({ buildname, root, overlayDir, prefix: null, extension: ".vue" });
    return {};
}
