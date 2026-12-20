// @DOC Documentation is automatically generated, based on the current source code of the build.
import { manualDirectory } from "./include/manualStore.mjs";

export default async function () {
    this.run.assets.init();
    // The stored manual's directory, read by the manual route, navigation and search hooks through their context
    // (selftest@worker/manual-release-only.mjs hands them a scratch directory the same way).
    return { manualDirectory: manualDirectory() };
}
