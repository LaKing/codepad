// @DOC Worker module generates documentation files
// The generation itself is run@doctag/generateDocumentation.mjs, run as boot step 9000 so that it is
// bounded by the boot sequence (60 s warning, no hard limit) instead of the 30 s module-init timeout,
// and so that every module's boot steps (namespace-scan included) have finished before it reads them.
// The doctag thread reports ready only after that step.
export default async function () {
    this.bootstep(9000).register(this.run.generateDocumentation);
    return {};
}
