// @DOC Counts this thread's manual extractions, so a selftest can prove that a normal boot made none.
// Who writes: only run@worker/extractManual.mjs, through record(), once per call. What a caller sees: count(), a number.
// Restart or recycle: the count starts again at 0 with the thread, which is exactly what it measures (extractions since
// this thread booted); selftest@worker/manual-release-only.mjs reads it after the boot.
let extractions = 0;

export function record() {
    extractions++;
}

export function count() {
    return extractions;
}
