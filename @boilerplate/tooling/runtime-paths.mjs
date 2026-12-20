// @DOC Shell interface to the same project/runtime resolver used by the Node master.
import { runtimePaths, startRun, currentRun, requireRun, linkProjectLog, linkFrameworkDocumentation } from "../core/runtime-paths.mjs";

// paths-current: the paths plus the current run in ONE node start, for callers
// (ready.sh) that need both. A missing current run is an empty last line, never
// a failure: the caller reports the absent log itself.
function currentOrEmpty(paths) {
    try {
        return currentRun(paths);
    } catch {
        return "";
    }
}

try {
    const paths = runtimePaths(process.argv[3]);
    const command = process.argv[2];
    if (command === "start") process.stdout.write(startRun(paths) + "\n");
    else if (command === "run") process.stdout.write(requireRun(paths, process.argv[4]) + "\n");
    else if (command === "current") process.stdout.write(currentRun(paths) + "\n");
    else if (command === "framework-documentation") linkFrameworkDocumentation(paths);
    else if (command === "project-log") linkProjectLog(paths);
    else if (command === "paths") process.stdout.write(Object.values(paths).join("\n") + "\n");
    else if (command === "paths-current") process.stdout.write([...Object.values(paths), currentOrEmpty(paths)].join("\n") + "\n");
    else throw new Error("Expected paths, paths-current, start, current or framework-documentation");
} catch (error) {
    process.stderr.write("Runtime: " + error.message + "\n");
    process.exitCode = 1;
}
