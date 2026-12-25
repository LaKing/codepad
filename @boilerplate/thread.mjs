// @DOC Thread boot process and global initialization, eg.: ß.getSomething();
// method functions - PascalCase eg.: ß.SomethingManager.getSomething();
// procedures - snake_case: eg.: ß.so_something_good
// constants - SCREAMING_SNAKE_CASE eg.: ß.SOMETHING
// static import filename - kebab-case eg. someone.do-something.mjs

import os from "node:os";
import fs from "node:fs";

import importFile from "./core/import.mjs";

import processConfiguration, { bootstrapRejection, MODULE_URL as processConfigurationURL } from "./core/process-configuration.mjs";
import * as shutdown from "./core/shutdown.mjs";
import { makeLogger } from "./logging/include/makeLogger.mjs";
import { captureLines, createLineWriter, patiently, writeLine, MODULE_URL as writeLineURL } from "./logging/include/writeLine.mjs";
import CoreLoader from "./core/core-loader.mjs";

import ModuleManager from "./core/module-manager.mjs";
import BootManager from "./core/boot-manager.mjs";
import * as bootPhases from "./core/boot-phases.mjs";
import seal from "./core/seal.mjs";
import * as childProcessIpc from "./core/child-process-ipc.mjs";
import * as threadSupervisor from "./core/thread-supervisor.mjs";
import * as masterShutdown from "./core/master-shutdown.mjs";
import * as giveUpRecord from "./core/give-up-record.mjs";
import {
    applyPersona,
    collectionTable,
    foreignThreadTarget,
    GENERATION_MARKER,
    mapOverlayParent,
    mapSourceParent,
    MODULE_URL as threadPersonaURL,
    observeResolutions,
    personaSuffixApplies,
    preparePersona,
    prepareSource,
    resolveParent,
    sourceRepositoryDirs,
} from "./core/thread-persona.mjs";
import { resolveDependencies } from "./core/thread-discovery.mjs";
import initThreads from "./core/init-threads.mjs";
import { MODE_KEYS } from "./core/unit-mode.mjs";
import { INSTANCE_KEYS } from "./core/instance-kind.mjs";
import { host } from "./platform/index.mjs";
import * as unixSockets from "./core/unix-sockets.mjs";
import * as runtimePaths from "./core/runtime-paths.mjs";
import * as datastorePaths from "./core/datastore-paths.mjs";
import * as documentFiles from "./core/document-files.mjs";
import * as documentFilesRemoval from "./core/document-files-removal.mjs";
import * as backupSpace from "./core/backup-space.mjs";
import * as mongodbConnection from "./core/mongodb-connection.mjs";
import * as collectionNamespaces from "./core/collection-namespaces.mjs";
import * as configLock from "./core/config-lock.mjs";
import * as processRegistry from "./core/process-registry.mjs";
import * as serviceControl from "./core/service-control.mjs";
import { secretsDirectory } from "./core/secrets-directory.mjs";
import * as print from "./logging/include/print.mjs";

const global = (0, eval)("this");
global["ß"] = () => {};
// Until @boilerplate-general/debug-logging defines the real glyphs.
global["ł"] = print.out;
global["Ł"] = print.out;
global["đ"] = (err, ...args) => {
    print.error(err, ...args);
    return err;
};
global["Đ"] = (err, ...args) => {
    if (err === null) return null;
    if (err === undefined) return null;
    (err instanceof Error ? print.lastWords : print.error)(err, ...args);
    if (err instanceof Error) process.exit(101); // match the real detonator (exit 101), not exit 0
    return err;
};

childProcessIpc.ipcThread();

export default async function init(b = {}) {
    // Boot phases (core/boot-phases.mjs): only clock reads on the way, the records are written where nothing waits on them.
    const tInit = performance.now();
    // Run mode is the unit's declaration (core/unit-mode.mjs), canonicalised by
    // the master into process.env.NODE_ENV before this child was forked. Entry
    // mode keys are stripped in the master too; stripping again at this second
    // assign site keeps "ignored" true of every path into ß, since prepOp would
    // otherwise let a surviving key win over the ß.PROD/ß.DEV constant files.
    for (const key of MODE_KEYS) delete b[key];
    // The same for the instance kind: ß.EPHEMERAL_INSTANCE answers only from the master's canonical BP_INSTANCE_KIND.
    for (const key of INSTANCE_KEYS) delete b[key];
    Object.assign(ß, b);

    // The Unix socket rule (core/unix-sockets.mjs) for module code, which may not import core by relative
    // path (check-relative-imports). Published here, not by an environmental-constants ß.*.mjs fallback:
    // that file would itself be a relative core import, and functions cannot ride the master's init payload.
    // Set before any collection loads, so module code may read it at top level.
    ß.UNIX_SOCKETS = Object.freeze({ ...unixSockets });
    // Vite and device listeners have their own bind policy, independent of the Linux proxy configuration.
    ß.DEFAULT_LISTENER_HOST = host.defaultListenerHost;
    // The other core helpers module code needs, on the same terms. ß.RUNTIME and ß.DATASTORE are not
    // here: the master computes both and sends them in the init payload. ß.SECRETS is an entry-overridable
    // constant, so it is computed only when the entry did not supply one.
    ß.RUNTIME_PATHS = Object.freeze({ ...runtimePaths });
    ß.DATASTORE_PATHS = Object.freeze({ ...datastorePaths });
    ß.DOCUMENT_FILES = Object.freeze({ ...documentFiles, ...documentFilesRemoval, descriptors: host.descriptors });
    ß.BACKUP_SPACE = Object.freeze({ ...backupSpace });
    ß.MONGODB_CONNECTION = Object.freeze({ ...mongodbConnection });
    ß.COLLECTION_NAMESPACES = Object.freeze({ ...collectionNamespaces });
    ß.CONFIG_LOCK = Object.freeze({ ...configLock });
    ß.PROCESS_REGISTRY = Object.freeze({ ...processRegistry });
    ß.PROCESS_CONFIGURATION = Object.freeze({ bootstrapRejection, MODULE_URL: processConfigurationURL });
    // Core rules no module code calls, published for the tester's selftests of them (a selftest lives in
    // a module and may not import core): the shutdown coordinator and its timing, the post-boot seal,
    // the IPC broker, the service unit renderer and control-record parser of the root helper, and the
    // master's supervisor with its shutdown, give-up record and dependency graph (the master itself has no ß).
    ß.SHUTDOWN = Object.freeze({ ...shutdown });
    // The log line writer (logging/include/writeLine.mjs). writeLine is called by module code: the fault and
    // authoring sinks of @boilerplate-general/debug-logging write through it, as the loggers do. captureLines is
    // the selftests' observation point; patiently wraps a logger's or đ's report that an exit follows (a hook-index
    // clash, the namespace gate); makeLogger and createLineWriter are published for selftests of them.
    ß.LOGGING = Object.freeze({ writeLine, captureLines, patiently, makeLogger, createLineWriter, WRITE_LINE_URL: writeLineURL });
    ß.THREAD_SUPERVISOR = Object.freeze({ ...threadSupervisor, ...masterShutdown, ...giveUpRecord, resolveDependencies });
    // collectionTable, prepareSource and GENERATION_MARKER: the vite-hmr backend validates a staged source generation
    // with the launch's own rules before it marks it (@vue-modules/vite-hmr include/sourceGenerations.mjs).
    ß.THREAD_PERSONA = Object.freeze({
        applyPersona,
        personaSuffixApplies,
        mapOverlayParent,
        mapSourceParent,
        preparePersona,
        foreignThreadTarget,
        observeResolutions,
        MODULE_URL: threadPersonaURL,
        resolveParent,
        sourceRepositoryDirs,
        collectionTable,
        prepareSource,
        GENERATION_MARKER,
    });
    ß.SEAL = Object.freeze({ seal });
    ß.CHILD_PROCESS_IPC = Object.freeze({ ...childProcessIpc });
    ß.SERVICE_CONTROL = Object.freeze({ ...serviceControl });
    if (ß.SECRETS === undefined) ß.SECRETS = secretsDirectory();

    ß.import = importFile;
    ß.import.imports = importFile.imports;

    // Promise-backed boot-readiness signal. ß.READY flips to true once
    // bootSequence() has run every step; ß.ready is the awaitable form so consumers can buffer
    // until then instead of polling. The RPC loader awaits ß.ready before
    // dispatching inbound calls, which closes the boot-window race in
    // which a half-wired receiver crashes on undefined imposed methods.
    let resolveReady;
    ß.ready = new Promise((r) => {
        resolveReady = r;
    });

    // The shutdown coordinator (core/shutdown.mjs) exists before any signal or
    // IPC handler can fire: every exit path — master `exit`, SIGTERM/SIGUSR1,
    // lost IPC channel, task completion — goes through its phases.
    ß.shutdown = shutdown.installShutdown(ß);
    // ß.READY is derived from boot completion and the coordinator's state
    // (core/shutdown.mjs defineReadiness): false now, true after markBooted(),
    // false again from the moment leaving begins. Never assign it.
    const markBooted = shutdown.defineReadiness(ß, ß.shutdown);

    await initThreads(b);

    processConfiguration();

    const loggers = await CoreLoader({ repository: ß.CWD, collection: "@boilerplate", module: "logging" });
    ß.getLoggers = () => loggers;

    ß.ModuleManager = ModuleManager(ß);

    ß.BootManager = BootManager(ß);

    ß.ModuleManager.setCommonContextFunction(function bootstep(sequence) {
        return {
            register: (fn, options = {}) =>
                ß.BootManager.register.call(this, {
                    sequence,
                    function: fn,
                    ...options,
                }),
        };
    });

    bootPhases.phase("process-start-to-init", tInit);
    bootPhases.phase("core-setup");

    const Repositories = await ß.ModuleManager.loadRepositories(ß.REPOSITORIES);
    bootPhases.phase("load-repositories");
    // we have organised the loading process into groups, these must be loaded and executed sequentially
    // Pitfall: one line on purpose — tester@dev selftest module-name-check pins the suffix list by this loop's line.
    for (const suffix of ["general", "loaders", "modules"]) await Repositories.loadCollectionsBySuffix(suffix).then(() => bootPhases.phase("load-collections-" + suffix));
    // Migration modules whose completion record is missing (worker only; core/module-manager.mjs DeferredModules).
    await ß.ModuleManager.loadDeferredModules();
    bootPhases.phase("load-deferred-modules");

    const boot = await ß.BootManager.bootSequence();

    // Shutdown began while booting (the master's exit, a signal): the coordinator is
    // already running its phases and owns the exit. Signalling ready now would race
    // a closing IPC channel and turn a clean stop into a boot failure. A boot that a
    // required step's failure interrupted has already logged its own notice.
    if (ß.shutdown.state() !== "running") {
        if (!boot.interrupted)
            ß.notice("boot finished after shutdown began (" + (ß.shutdown.requested()?.reason ?? ß.shutdown.state()) + ") — stopped during boot, not signalling ready");
        return;
    }

    // Boot is complete — every module has loaded and every bootstep has run.
    // Marking the boot and resolving the
    // promise makes ß.READY true and unblocks anything that was awaiting on
    // ß.ready (notably the RPC loader, which buffers inbound calls until this
    // point so receivers never see a half-wired module context).
    // Sealed first: whatever waits for readiness already runs under the sealed relations.
    ß.ModuleManager.sealRelations();
    markBooted();
    const tBooted = performance.now();
    resolveReady();

    process.title = ß.THREAD + "@" + (ß.NAME || ß.PROJECT);

    seal(ß);

    ß.msg(
        new Date().toLocaleString("en-GB").replace(",", "").replace(/\//g, "."),
        ß.HOSTNAME || os.hostname(),
        ß.NAME || process.argv[1].split("/").pop().split(".")[0],
        ß.BUILD_VERSION || "-",
        //ß.THREAD,
        "on node",
        process.versions.node,
        process.platform,
        process.env.NODE_ENV,
        process.pid,
        ß.CWD, //process.cwd(),
        ß.DEBUG ? "DEBUG" : "",
        " ~" + Math.floor(process.uptime() * 1000) + " ms",
        process.title,
        //process.argv.join(" "),
        Object.keys(ß.thread()?.roles || {}).join(" "),
        ß.thread().roles?.servers?.port || ß.thread().roles?.proxy?.port || "",
    );

    // Write loaded module list and dependency graph for this thread
    try {
        const modules = ß.modules ? ß.modules() : [];
        fs.writeFileSync(ß.BPLOG + "/.modules", modules.join("\n") + "\n");
    } catch {}
    try {
        const relations = ß.ModuleManager.listRelations ? ß.ModuleManager.listRelations() : [];
        const lines = relations.map((fn) => fn.name);
        fs.writeFileSync(ß.BPLOG + "/.dependencies", lines.join("\n") + "\n");
    } catch {}

    // Readiness delivery is FATAL when it fails: the promise-backed send
    // resolves with the send error (never rejects, so ordinary fire-and-forget
    // emits cannot produce unhandled rejections). If the master never received
    // thread:ready, dependents would wait forever — and a task would exit 0
    // while the master still considers it un-ready. Throwing here exits this
    // thread non-zero (the init IPC handler treats a boot failure as fatal),
    // engaging the master's crash/respawn/cascade machinery instead.
    // The port travels on the readiness signal so the master can correct its
    // map when this thread had to re-acquire after losing the bind race. The
    // binder (@fastify-modules/fastify/module@servers.mjs) writes the actually
    // bound port into the registry before this point, so it is the real one —
    // the same value the boot line above printed.
    const readyError = await ß.emit("thread:ready", { thread: ß.THREAD, port: ß.thread.port(ß.THREAD) });
    const tSignalled = performance.now();
    if (readyError) throw readyError;
    // Written once the signal is handed to the channel: readiness never waits on these two records.
    bootPhases.phase("steps-to-ready", tBooted);
    bootPhases.phase("ready-to-signalled", tSignalled);

    // Task threads run to completion: their work is their boot sequence, so
    // once ready is signalled (and confirmed flushed above) the process exits
    // 0 — matching the documented lifecycle contract instead of idling on
    // live timers/IPC handles (an idle builder or doctag retains ~800MB). A task with self-managed post-ready work (the tester
    // orchestrates the selftest suite after boot and exits 0/1 itself)
    // declares `exit: "self"` in its thread definition.
    const definition = ß.thread() || {};
    if (definition.lifecycle === "task" && definition.exit !== "self") {
        // Non-gating tail work: a task may run diagnostics detached from the
        // boot sequence so they never delay thread:ready (and the dependent
        // fork wave). Subscribing to `taskExit` (hooks/taskExit@<thread>.mjs)
        // lets the task await that work here, AFTER ready, before exiting.
        // @hook-optional(taskExit) an extension point no task subscribes to at present.
        if (ß.hooks.taskExit) await ß.hooks.taskExit();
        ß.msg("task complete — exiting");
        await ß.shutdown.request(0, "task complete");
    }
}

ß.on("@boilerplate:thread:init", init);
