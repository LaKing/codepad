// @DOC Resolves a module's vue source directory, preferring an HMR overlay directory when present and respecting authoritative overlay manifests on deletion
import { promises as fs } from "node:fs";
import path from "node:path";

const MANIFEST_FILE = ".hmr-dirs.txt";

export default async function resolveModuleVueDir({ module, dir, overlayDir }) {
    const { repository, collection } = ß.ModuleManager.getModuleContext(module);
    if (overlayDir) {
        const candidate = path.join(overlayDir, collection, module, dir);
        try {
            if ((await fs.stat(candidate)).isDirectory()) return candidate;
        } catch {
            // If the overlay carries an authoritative manifest (written by hmr.sh), absence means the
            // directory was deleted in authoring — do not resurrect the deployed release copy.
            try {
                await fs.access(path.join(overlayDir, MANIFEST_FILE));
                return null;
            } catch {
                // partial/unmanifested overlay: fall through to release module directory
            }
        }
    }
    return path.join(repository, collection, module, dir);
}
