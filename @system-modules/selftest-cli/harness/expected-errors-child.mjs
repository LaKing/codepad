// @DOC Isolated child for selftest-cli/expected-errors-declared: provokes a real đ and a real red line through the framework's own sinks, with stderr in the parent's scratch file.
//
// argv: [node, this-script, frameworkRoot, mode]
//   "undeclared" — inside a registered test, nothing declared.
//   "declared"   — inside a registered test, the same two reports under ß.selftest.captureErrors.
//   "outside"    — the same two reports with no test running.
// stdout carries { mode, entry, captured } as one JSON line.
//
// A child because the undeclared side really writes the lines the gate fails on: in the thread's own
// process they would land in project.log and turn every verification red. The sinks, the context and the
// registry are the real files; ß holds only what they read from it. No framework boots here.
import { pathToFileURL } from "node:url";

const [root, mode] = process.argv.slice(2);
const load = (file) => import(pathToFileURL(root + "/" + file).href);

globalThis.ß = { THREAD: "probe", THREAD_LOGGING_PREFIX: "P" };
// đ prints through the kernel's line writer, as the loggers do.
ß.LOGGING = { writeLine: (await load("@boilerplate/logging/include/writeLine.mjs")).writeLine };
ß.context = await (await load("@boilerplate-general/ambient-context/ß.context.mjs")).default();
ß.selftestRoute = (await load("@boilerplate/logging/ß.selftestRoute.mjs")).default;
ß.selftestRedLines = (await load("@boilerplate/logging/ß.selftestRedLines.mjs")).default();
await load("@boilerplate-general/debug-logging/ß.determinator.mjs");
ß.err = (await load("@boilerplate/logging/ß.err.mjs")).default;
const registry = (await load("@boilerplate-loaders/selftest/ß.selftest.mjs")).default();

function provoke() {
    đ(new Error("planted failure"));
    ß.err("planted red line");
}

let entry = null;
let captured = 0;
if (mode === "outside") {
    provoke();
} else {
    const fn = async () => {
        if (mode === "undeclared") return provoke();
        const { errors } = await registry.captureErrors(async () => provoke());
        captured = errors.length;
    };
    registry.register({ module: "probe", name: mode, file: "expected-errors-child", fn });
    [entry] = await registry.run();
}
process.stdout.write(JSON.stringify({ mode, entry, captured }) + "\n");
