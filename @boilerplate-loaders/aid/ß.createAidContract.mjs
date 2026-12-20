// @DOC `ß.createAidContract(resolveSchema)`: the loader's argument contract (include/contract.mjs) for aids registered outside aid/ directories, such as @ai-modules/custom-aids.
// A primitive rather than a module-context member: custom aids are built on servers threads and pinned by
// worker selftests, while this loader's module@servers.mjs runs on servers threads only. Callers declare it
// with this.impose(ß.createAidContract). `ß.createAidContract.normalizeSchema` is the schema canonicalisation the
// contract applies, published beside it for the tester's selftest of both (a loader module holds no selftest/).
import { createContract } from "./include/contract.mjs";
export { normalizeSchema } from "./include/contract.mjs";

export default function createAidContract(resolveSchema) {
    return createContract(resolveSchema);
}
