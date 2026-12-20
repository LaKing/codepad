// @DOC Sorts path array by filename rather than full path
// NO CONSUMER: nothing in the framework or the applications calls ß.sortPathsArrayByFilename. It stays published on purpose; drop this line with the first caller.
import * as path from "path";
const sep = path.sep;

export default function sortPathsArrayByFilename({ modulefiles }) {
    return modulefiles
        .map((e) => e.split(sep).reverse().join(sep))
        .sort()
        .map((e) => e.split(sep).reverse().join(sep));
}
