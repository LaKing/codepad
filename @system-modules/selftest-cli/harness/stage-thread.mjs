// @DOC Fixture thread and its CLI client for @boilerplate/tooling/test-stage-selftest-parallel.mjs: the real selftest runner, CLI hooks and eval in a process of its own, reached through files instead of a Unix socket.
//
// Thread:  node stage-thread.mjs serve <frameworkRoot> <dir>      serves the fixture <dir>/fixture.json
// Client:  node stage-thread.mjs call <dir> <CLI arguments>...    what runtime/processes/cli/<starter>.<thread> is elsewhere
//
// fixture.json: { name, lifecycle, runner, concurrency, deadlineMs, graceMs, loadHold, lanes, tests: [{ key, isolated, serial, skip, ms,
// cleanupMs, hang, hold, block, fail, note }] }. `cleanupMs` runs in a finally after `ms`; `hold`: the body lasts until the
// file `<dir>/release-<test name>` exists, so a case does not depend on how fast the machine is; `block` does the same and
// holds the event loop meanwhile; `fail`, `note` and `skip` are the error, note and reason text. `loadHold`: loading the
// test files lasts until `<dir>/release-load` exists, from the first request that runs tests on.
// `runner`: "current"; "signal" (like 0.4.383 up to this change: `signal` and inFlight(), no --cancel and no ordered
// phases); "bare" (SIMULATED older runner: no features, no running(), no inFlight(), `signal` ignored).
// `requests.log` gets each request as it arrives, the `first` each run was given, and "cancel taken" once a request was told to stop. `spans.log` beside <dir> gets `start|end <thread> <key> <ms>` as a body starts and ends. `<dir>/fault` breaks the reply
// of the next selftest request: "empty", "cut" (half of it) or "cut-after-marker" (the closing line's text, no line end). `<dir>/probe-fault`, `<kind> <times>`, breaks that many
// replies to `eval`: "epipe" (the process closed the connection) or "cut".
// No framework boots here; ß holds only what those files read.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const alive = (pid) => {
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
};

async function call(dir, args) {
    const refuse = (text) => {
        process.stderr.write(text + "\n");
        process.exit(1);
    };
    const pid = Number(fs.existsSync(dir + "/pid") ? fs.readFileSync(dir + "/pid", "utf8") : 0);
    if (!pid || !alive(pid)) refuse("connect ECONNREFUSED ipc.socket");
    const file = path.join(dir, "calls", process.hrtime.bigint() + "-" + process.pid);
    fs.writeFileSync(file + ".tmp", JSON.stringify(args));
    fs.renameSync(file + ".tmp", file + ".request");
    const running = args[0] === "selftest" && !args.some((a) => a === "--list" || a.startsWith("--cancel="));
    if (running) fs.writeFileSync(dir + "/client.pid", String(process.pid));
    while (!fs.existsSync(file + ".reply")) {
        if (!alive(pid)) refuse("CLI transport closed without a response");
        await sleep(15);
    }
    const { response, exitCode } = JSON.parse(fs.readFileSync(file + ".reply", "utf8"));
    if (args[0] === "eval" && fs.existsSync(dir + "/probe-fault")) {
        const [kind, times] = fs.readFileSync(dir + "/probe-fault", "utf8").split(" ");
        if (Number(times) > 1) fs.writeFileSync(dir + "/probe-fault", kind + " " + (times - 1));
        else fs.rmSync(dir + "/probe-fault");
        refuse(kind === "epipe" ? "write EPIPE" : response.slice(0, 20));
    }
    const fault = running && fs.existsSync(dir + "/fault") ? fs.readFileSync(dir + "/fault", "utf8") : "";
    if (fault) fs.rmSync(dir + "/fault");
    if (fault === "empty") refuse("CLI transport closed without a response");
    const text =
        fault === "cut" ? response.slice(0, response.length / 2) : fault === "cut-after-marker" ? response.slice(0, response.lastIndexOf("\n")) + " ... DONE" : response + "\n";
    process.stdout.write(text, () => process.exit(exitCode));
}

async function serve(root, dir) {
    const fixture = JSON.parse(fs.readFileSync(dir + "/fixture.json", "utf8"));
    // @import-reviewed the framework root is handed over by the offline regression; what is loaded are the runner, CLI, eval, context and logging files named below
    const load = (file) => import(pathToFileURL(root + "/" + file).href);
    const nothing = () => {};
    globalThis.ß = { THREAD: fixture.name, STARTER: "T", THREAD_LOGGING_PREFIX: "P", RUNTIME: { root: path.resolve(dir, "../../runtime") }, LOGGING: { writeLine: nothing } };
    Object.assign(ß, { PROCESS_CONFIGURATION: { bootstrapRejection: nothing }, ntc: nothing, log: nothing, err: nothing });
    // Pitfall: not `ß.thread = …`. The core publishes ß.thread without a ß.thread.mjs file, so check-optional-dependencies
    // would take a plain assignment here for the factory of this module.
    Object.assign(ß, { thread: () => ({ lifecycle: fixture.lifecycle ?? "service" }) });
    ß.config = { selftest: { runner: { concurrency: fixture.concurrency ?? 3, testDeadlineMs: fixture.deadlineMs ?? 60000, lanes: fixture.lanes ?? 2 } } };
    ß.context = await (await load("@boilerplate-general/ambient-context/ß.context.mjs")).default();
    ß.selftestRoute = (await load("@boilerplate/logging/ß.selftestRoute.mjs")).default;
    ß.selftestRedLines = (await load("@boilerplate/logging/ß.selftestRedLines.mjs")).default();
    ß.unhandledRejection = (await load("@boilerplate-general/debug-logging/ß.unhandledRejection.mjs")).default();
    ß.eval = (await load("@boilerplate-general/eval-functions/ß.eval.mjs")).default;

    const registry = (await load("@boilerplate-loaders/selftest/ß.selftest.mjs")).default();
    const S = { ...registry };
    const log = (line) => fs.appendFileSync(dir + "/requests.log", line + "\n");
    const run = ({ signal, ...options } = {}) => {
        log("run first=" + JSON.stringify(options.first ?? null));
        return registry.run({ orphanGraceMs: fixture.graceMs ?? 300, ...options, ...(fixture.runner === "bare" ? {} : { signal }) });
    };
    S.run = run;
    if (fixture.runner !== "current") S.features = registry.features.filter((f) => f !== "cancel" && f !== "ordered-phases");
    if (fixture.runner === "bare") for (const name of ["features", "running", "inFlight"]) delete S[name];
    const released = (name) => fs.existsSync(dir + "/release-" + name);
    let runAsked = false;
    if (fixture.loadHold)
        S.load = async () => {
            while (runAsked && !released("load")) await sleep(20);
            return registry.load();
        };
    ß.selftest = S;
    const span = (what, key) => fs.appendFileSync(path.join(dir, "../spans.log"), what + " " + fixture.name + " " + key + " " + Date.now() + "\n");
    for (const t of fixture.tests) {
        const [module, name] = t.key.split("/");
        const fn = async () => {
            span("start", t.key);
            try {
                while (t.block && !released(name)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
                await (t.hang ? new Promise(nothing) : sleep(t.ms ?? 20));
                while (t.hold && !released(name)) await sleep(20);
                if (t.fail) throw new Error(t.fail);
                if (t.skip) return S.skip(t.skip);
                if (t.note) return S.note(t.note);
            } finally {
                if (t.cleanupMs) await sleep(t.cleanupMs);
                span("end", t.key);
            }
        };
        registry.register({ module, name, file: "fixture", fn, isolated: t.isolated ? "fixture" : undefined, serial: t.serial ? "fixture" : undefined });
    }

    const command = (await load("@system-modules/cli/run/command.mjs")).default;
    const hooks = [];
    for (const file of ["cli/hooks/clicmd.eval.mjs", "selftest-cli/hooks/clicmd.selftest.mjs"]) hooks.push((await load("@system-modules/" + file)).default);
    const self = { fun: {}, run: { resolveEvalContext: (await load("@system-modules/cli/run/resolveEvalContext.mjs")).default }, ntc: nothing, nfo: async () => ({}) };
    for (const name of ["parseEvalFlags", "evalOrigin", "principalFailure"]) self.fun[name] = (await load("@system-modules/cli/fun/" + name + ".mjs")).default;
    // clicmd.eval asks for the operator's view of its own module; this thread has no other module to reach.
    Object.assign(ß, { ModuleManager: { getModuleContextForResource: () => self } });
    self.cli = async (envelope) => Object.assign({}, ...(await Promise.all(hooks.map((hook) => hook.call(self, envelope)))));

    fs.mkdirSync(dir + "/calls", { recursive: true });
    fs.writeFileSync(dir + "/pid", String(process.pid));
    const answer = async (file) => {
        const args = JSON.parse(fs.readFileSync(file + ".request", "utf8"));
        fs.rmSync(file + ".request");
        const what = args[0] === "eval" ? "eval " + (args[1].match(/function (\w+)/)?.[1] ?? "other") : args.join(" ");
        log(what);
        if (args[0] === "selftest" && !/--(list|cancel=)/.test(what)) runAsked = true;
        const reply = await command.call(self, { args, cwd: "/", user: "fixture" });
        if (/^(selftest --cancel=|eval cancel$)/.test(what) && /cancelled: no further|"cancelled":true/.test(reply.response)) log("cancel taken");
        fs.writeFileSync(file + ".part", JSON.stringify(reply));
        fs.renameSync(file + ".part", file + ".reply");
    };
    for (;;) {
        for (const name of fs.readdirSync(dir + "/calls").sort()) if (name.endsWith(".request")) answer(path.join(dir, "calls", name.slice(0, -".request".length)));
        await sleep(10);
    }
}

const [what, ...rest] = process.argv.slice(2);
await (what === "serve" ? serve(...rest) : call(rest[0], rest.slice(1)));
