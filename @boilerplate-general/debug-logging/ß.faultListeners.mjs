// @DOC `ß.faultListeners.register(fn)` — the extension point through which đ, Đ and unhandled rejections reach a consumer (devpanel-reporter) without parsing log output; `ß.faultListeners.receipt(err)` tells đ's caller what became of its fault
/* @DOC
### Fault listeners
`đ`, `Đ` and the unhandled-rejection trap write their box straight to the log (`include/print.mjs`), not through a
logger, so the logger extenders never
see them. `ß.faultListeners.register(fn)` is their extension point: `fn({ source, headline, args, frames })` runs
synchronously before the box is printed, after the confidential redaction and after the expected-error capture
(a `ß.selftest.captureErrors` fault never reaches it). `source` is `"đ"`, `"Đ"` or `"unhandledRejection"`;
`frames` are the parsed frames the box prints. A listener that throws is skipped.

A listener that records faults answers with an object: `{ persisted: true, … }` when the fault is stored,
`{ persisted: false, retry: true, reason }` when it failed to store it (emitting again may succeed), or
`{ persisted: false, retry: false, reason }` when it does not record this fault by policy. After `đ(err, …)`
returns, `ß.faultListeners.receipt(err)` gives the caller `{ state, reason?, answers }`: `"recorded"` (some
recorder stored it), `"dropped"` (a recorder failed, or the fault reached no listener although some are
registered) or `"unrecorded"` (no recorder took it: none registered, excluded by policy, or a shutdown
interruption). Inside `ß.selftest.captureErrors` the state is `"recorded"` (`by: "selftest-capture"`): the
capture array is the record the test reads. `null` means no receipt: `err` was a primitive, never went through
`đ`, or its latest `đ` itself failed (each `đ` drops the previous receipt first, so a reused err never shows an
earlier outcome). An origin that keeps a "reported" marker saves it only on `"recorded"`.
*/
import { receipt, register } from "./include/fault-listeners.mjs";

// Only registration and the receipt are published: notify() belongs to the three sinks, so nothing else can inject a fault.
export default function () {
    return { register, receipt };
}
