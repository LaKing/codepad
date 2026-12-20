// @DOC CLI help line for build-manual
export default async function ({ args }) {
    if (args.length > 0) return;
    return { "build-manual": "build-manual - build /manual-<lang>.html for every language into runtime/ (run by a full production release)" };
}
