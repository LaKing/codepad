// @DOC Compiles and runs function in VM context
import vm from "vm";

export default function bp_function(src, context = {}) {
    // The second compiler in the repository, and therefore the second place
    // admin-authored source could execute. A validation probe denies it here for
    // the same reason it denies `compileVm`: `vm.compileFunction` runs the source
    // immediately, and non-execution is the whole boundary
    // (assistant-validation-probe-sandbox). `ß.getVmFunction` owns the probe ALS,
    // so on a thread that does not load it no probe can be active either — the
    // optional call is exact rather than lenient.
    ß.getVmFunction?.refuseUnderProbe?.("function", "ß.function");
    const fn = vm.compileFunction(src, Object.keys(context), { parsingContext: vm.createContext(context) });
    return fn(...Object.values(context));
}
