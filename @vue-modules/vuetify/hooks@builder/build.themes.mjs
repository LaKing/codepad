// @DOC Collects theme definitions during build
export default async function ({ ...args } = {}) {
    await this.collect({ ...args, prefix: "theme" });
}
