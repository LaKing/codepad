// @DOC The master's port plan: who answers the outside world (ß.PUBLIC_PORT), the instance name, the ports of listeners that are not threads, the reserved set, and the allocation of every server thread's port before the first fork.
/* @DOC
## Port plan

`planPorts()` settles, before anything is forked (`starter.mjs`), everything about ports that a thread must not
decide for itself; the rules it applies are in `core/instance.mjs`. Its result travels to every thread in the init
payload, so the master's value and the bound value are the same value.

A case in which the public entry is not knowable is fatal rather than defaulted to 443: the CORS allowlist and the
Socket.IO build constant are derived from ß.PUBLIC_PORT, so an instance can bind every port and still be
unreachable from a browser — a wrong answer would surface as a broken origin check hours later, in the client, with
nothing in the server log. Such a case throws an Error marked `fatal`, whose message the master prints as its FATAL line.
*/
import { allocatePorts, instanceTag, listenerPorts, portOwners, reservedPorts, resolveInstance, resolvePublicEntry, resolvePublicPort, resolveVitePort } from "./instance.mjs";
import * as print from "../logging/include/print.mjs";

function fatal(message) {
    return Object.assign(new Error(message), { fatal: true });
}

// definitions: thread → definition (the public entry's port may be rewritten in place, see below).
// listenerDeclarations: the merged listeners.mjs results. config: the entry file's options.
export function planPorts({ definitions, listenerDeclarations, config, env = process.env, log = print.lines }) {
    // WHO answers the outside world. With a reverse proxy linked it is the proxy, on SERVER_PORT (default 443).
    // With no proxy the application's own https thread IS the public entry: it keeps its declared port, and
    // ß.PUBLIC_PORT follows IT rather than a 443 nothing listens on.
    const entry = resolvePublicEntry({ definitions, config, env });
    if (entry.conflict) throw fatal("two modules declare publicListener (" + entry.conflict.join(", ") + "). One public port cannot have two owners — unlink one of them.");
    if (entry.contradiction) {
        throw fatal(
            `SERVER_PORT=${entry.declared} and PORT_${entry.thread.toUpperCase()}=${entry.pinned} both describe the ${entry.thread} thread, which IS the public entry, and disagree.` +
                " It would advertise one port and bind the other — declare only one.",
        );
    }
    if (!entry.external && entry.candidates?.length > 1) {
        throw fatal(
            `${entry.candidates.length} https threads (${entry.candidates.join(", ")}) and no proxy to front them — ß.PUBLIC_PORT cannot name one of them.` +
                " Link @fastify-modules/proxy, or leave exactly one thread without `tls: false`." +
                " Serving several public https listeners needs a per-thread public port, not a single ß.PUBLIC_PORT.",
        );
    }
    // An explicitly declared SERVER_PORT outranks the thread's own literal, the same way PORT_<THREAD> does.
    // Applied to the definition BEFORE allocation so the one value is what the master reserves and what the
    // thread binds. Safe against the split above: a contradicting PORT_<THREAD> is already fatal.
    if (!entry.external && entry.thread && entry.declared !== undefined && entry.declared !== entry.own) {
        log.log("#", `${entry.thread}: public entry moved to declared SERVER_PORT ${entry.declared} (was ${entry.own})`);
        definitions[entry.thread].roles.servers.port = entry.declared;
    }
    const publicPort = entry.port ?? resolvePublicPort({ config, env });
    const vitePort = resolveVitePort({ config, env });
    // Resolved once, here, so a name that cannot be a cookie name fails BEFORE the first fork rather than in
    // every child independently.
    const instanceName = resolveInstance({ config, env });
    // Listeners outside the thread registry, from their own declarations (PORT_<NAME> still overrides). This is
    // what makes a module-configured fixed port — minew's device-facing gateway — owned and reserved BEFORE any
    // dynamic allocation, and it is what the listener binds.
    const listeners = listenerPorts({ declarations: listenerDeclarations, config, env });
    // Ports no dynamic allocation may claim, computed once before any backend binds and shipped to every child
    // (a thread that loses the bind race re-acquires with the same exclusions).
    const reserved = reservedPorts({ definitions, listeners, publicPort, vitePort, config, env });
    // Which listener each known port belongs to. A dynamic thread's hint is only probed when the port is unowned
    // or its own — so a stage instance whose SERVER_PORT/VITE_PORT/PORT_<NAME> lands on a declared hint cannot
    // have that port taken by a backend before its owner binds.
    const owners = portOwners({ definitions, listeners, publicPort, vitePort, config, env });

    // Acquires every server thread's port: fixed listeners keep their configured port untouched; dynamic ones try
    // their declared port as a hint first, which leaves a single-instance deployment on its declared numbers, and
    // fall back to a kernel-assigned, non-reserved port only when the hint is taken by another instance (or by a
    // sibling thread declaring the same number). Resolves to thread → port.
    async function allocate() {
        try {
            return await allocatePorts({
                definitions,
                reserved,
                owners,
                host: env.SERVER_HOST || "0.0.0.0",
                config,
                env,
                onFallback: (thread, hint, port) => log.log("#", `${thread}: declared port ${hint} is taken — acquired ${port}`),
                onReserved: (thread, hint, owner) => log.log("#", `${thread}: declared port ${hint} is reserved for ${owner} — acquiring a free one instead`),
            });
        } catch (err) {
            throw fatal("port allocation failed — " + err.message);
        }
    }

    return { publicPort, vitePort, instanceName, instanceTag: instanceTag(instanceName), listeners, reserved, allocate };
}
