// @DOC Per-instance runtime identity: the fixed-vs-dynamic port rule, the reserved-port set, port acquisition, the instance tag
/* @DOC
## Instance runtime helpers

Several instances of one application run side by side in one container. What
separates them is their PUBLIC port; everything else either follows from it or
is acquired at boot. This module holds the pure, `ß`-free part of that — the
master process has no `ß`, and both the master and every thread must reach the
same answers, so the arithmetic lives in exactly one place.

### The fixed-vs-dynamic rule

> A listener's port may be acquired dynamically exactly when every client that
> reaches it lives INSIDE the instance and can therefore be told the port at
> runtime. A listener with any client outside the instance must keep a port
> that party can know a priori: fixed, and configurable per instance.

Applied to this framework, the only in-instance client of a server thread's
listener is the reverse proxy. A `roles.servers` thread declaring `tls: false`
declares a plaintext listener that clients outside the instance address
directly (the `mcp` thread's local tooling), so its port is fixed. The proxy
can reach it as well: it picks `http://` or `https://localhost:<port>` from the
same `tls` declaration (`@fastify-modules/proxy/include/upstream.mjs`), but it
is not the thread's only client.

That premise has a second half, which used to be assumed rather than tested:
**the proxy has to exist.** It is an ordinary module, and an application need
not link it — codepad serves its own TLS and links none. With no proxy there is
no in-instance client at all, so every https thread is reached from outside and
is fixed for the same reason `tls: false` is. `classifyPort()` therefore takes
the topology (`proxied`) alongside the definition; it still enumerates no thread
names, and a thread added tomorrow is classified by the same two tests.

A module that binds the public port ITSELF declares `publicListener: true` in
its `threads.mjs` — the proxy is the only one in tree, and that declaration is
what `hasPublicListener()` reads. Nothing looks for a thread called "proxy".

Listeners that are not `roles.servers` threads at all — the proxy's own public
port, the Vite dev server, `@sensor-modules/minew`'s device-facing TCP gateway
— are outside the registry. They are fixed, and they are RESERVED (below) so no
dynamic allocation can claim them.

### Per-instance configuration channel

`PORT_<NAME>` (upper-cased listener name) in the entry config or the
environment sets a listener's port for THIS instance — `PORT_MCP=7901`,
`PORT_MINEW=4100`. Entry config wins over the environment, matching `prepOp`'s
established override direction. The channel is the same value for both roles it
plays: it is what the listener binds AND what the master reserves, so there is
one value in one place and nothing can drift.

### Listeners the registry cannot see

A `PORT_<NAME>` an operator did not declare tells the master nothing, so a
listener outside the thread registry needs a way to state the port it will
ACTUALLY bind — including one that comes from its own module configuration,
which the master cannot read (it has no `ß`, no modules and no config loader).
It states it in a module-root `listeners.mjs`, discovered by the master in the
same scan as `threads.mjs`:

```js
export default function ({ config, env, cfg }) {
    return { minew: { port: <the port this listener will bind> } };
}
```

The declaration is evaluated BEFORE the first fork, `PORT_<NAME>` still
overrides it (`listenerPorts()`), and the resolved map is both reserved and
handed to every thread in the init payload — so the listener binds the master's
value (`ß.thread.listenerPort`) instead of re-deriving one that could differ.
One value, resolved once, in the map before any dynamic allocation runs.

For a FIXED thread the channel sets the port it binds; for a DYNAMIC one it
pins the hint. `SERVER_PORT` and `VITE_PORT` keep their own established names.

### Ownership, and why a hint is not automatically granted

`portOwners()` maps every a-priori-known port to the listener it belongs to:
the public port WHEN A PROXY WILL BIND IT, the Vite dev server, every fixed
thread, every listener a module declared in its `listeners.mjs`, and every
`PORT_<NAME>` an operator declared.

The public claim is conditional because it was the one entry that named an
owner which need not exist. `SERVER_PORT` defaults to 443, so a proxy-less
application reserved 443 for a listener nothing would ever answer for, and then
refused it to the very thread serving the public — the thread relocated to a
kernel port and the site was unreachable at its own address, with no error
anywhere. With no proxy the https threads are fixed (above), so each claims its
own port through the ordinary fixed-thread path and the public port needs no
separate owner. A dynamic thread's hint is probed only when
that port is unowned or owned by that same thread — otherwise the hint is
skipped and a kernel port is taken instead. Without that test a stage instance
declaring `SERVER_PORT=8001` would hand 8001 to the `admin` thread at
allocation time and the proxy's own (deliberately fatal) public bind would then
fail: exactly the collision the reservation exists to prevent, arriving through
the one path that never consulted it.

### Acquisition

Dynamic ports are acquired BY THE MASTER, before any thread is forked, so the
master owns the authoritative map from the first moment. Each thread's declared
port is tried first as a HINT — a single instance therefore keeps today's
numbers exactly — and the kernel assigns one only when the hint is taken. Every
probe socket is held open for the whole batch, so two threads declaring the
same port (the historical `duma`/`share` 8005 clash) cannot both be handed it.
A kernel-assigned port that falls inside the reserved set is rejected and
re-rolled: reserved ports are excluded from the pool BEFORE any backend binds,
not checked afterwards.
*/

import net from "node:net";
import path from "node:path";

// How many kernel assignments to reject before giving up. Reserved ports sit
// far outside the ephemeral range in every real topology, so this is a
// runaway guard, not a working retry budget.
const DYNAMIC_ATTEMPTS = 32;

export const DEFAULT_PUBLIC_PORT = 443;
export const DEFAULT_VITE_PORT = 9000;

function toPort(value) {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > 65535) return undefined;
    return n;
}

// Does this application contain a listener that binds the public port itself?
// The reverse proxy declares `publicListener: true`; nothing looks for a thread
// by name, so an application that links no proxy simply has none.
export function hasPublicListener(definitions = {}) {
    return Object.values(definitions).some((definition) => definition?.publicListener === true);
}

// The rule, as code. "none" = not a listening thread at all.
//
// `proxied` is the topology: does something front this application's https
// threads. It defaults to true, which is the shape every caller that has no
// registry to consult (a bare definition, a unit test) should assume.
export function classifyPort(definition = {}, { proxied = true } = {}) {
    const servers = definition?.roles?.servers;
    if (!servers) return "none";
    // A plaintext thread has clients outside the instance that address it
    // directly; the proxy reaching it over http:// does not change that.
    if (servers.tls === false) return "fixed";
    // And with no proxy at all, neither is an https thread: the outside world
    // connects to it directly, so relocating it would silently move a port some
    // outside party already holds. Fixed means a clash surfaces as that
    // thread's own EADDRINUSE instead.
    return proxied ? "dynamic" : "fixed";
}

// The per-instance channel of ANY listener, thread or not: entry config, then
// environment, then whatever the listener itself declares as its default.
export function configuredPort(name, declared, { config = {}, env = {} } = {}) {
    const key = "PORT_" + String(name).toUpperCase();
    return toPort(config[key]) ?? toPort(env[key]) ?? declared;
}

const PORT_CHANNEL = /^PORT_[A-Z0-9_]+$/;

// The public port as an OPERATOR DECLARED it, or undefined when nobody did.
// The distinction is load-bearing: 443 arrived at by default is a fallback, not
// an assertion, and must never be strong enough to take a port away from a
// thread that did declare one. Conflating the two is what let an unstated
// default reserve 443 against the only thread that wanted it.
export function declaredPublicPort({ config = {}, env = {} } = {}) {
    return toPort(config.SERVER_PORT) ?? toPort(env.SERVER_PORT);
}

export function resolvePublicPort({ config = {}, env = {} } = {}) {
    return declaredPublicPort({ config, env }) ?? DEFAULT_PUBLIC_PORT;
}

export function resolveVitePort({ config = {}, env = {} } = {}) {
    return toPort(config.VITE_PORT) ?? toPort(env.VITE_PORT) ?? DEFAULT_VITE_PORT;
}

// The config directory, resolved exactly as `ß.CFG` resolves it — the master
// has no ß and must still hand a module's listeners.mjs the directory its own
// configuration lives in. The two derivations are pinned against each other by
// the instance-ports selftest.
export function resolveConfigDir({ config = {}, env = {} } = {}) {
    return path.resolve(config.CFG || env.CFG || env.CONFIG_DIR || "./config");
}

/*
 * The ports of the listeners modules declared in `listeners.mjs`, resolved
 * name → port: the operator's `PORT_<NAME>` first, then the port the module
 * says it will bind. A declaration that resolves to nothing usable is dropped
 * rather than reserved, so a broken declaration cannot take a port away from
 * the pool.
 */
export function listenerPorts({ declarations = {}, config = {}, env = {} } = {}) {
    const ports = {};
    for (const [name, declaration] of Object.entries(declarations)) {
        const port = toPort(configuredPort(name, declaration?.port, { config, env }));
        if (port !== undefined) ports[name] = port;
    }
    return ports;
}

// Instance identity. Co-hosted instances are separated by NAME, not by port: a
// name survives a port change, reads legibly in a cookie jar, and is what the
// operator typed when installing the instance. It is DECLARED, never derived
// from the runtime directory — with `-` as the instance delimiter
// (`/srv/d250.hu-devel`) a folder name has no unambiguous boundary, and an
// application whose own name ends in `-devel` would tag itself.
//
// `INSTANCE=<name>` lives in the instance's own `.env`, the per-instance
// channel `install-instance.sh` writes and the operator may edit afterwards.
// An instance that declares none is UNTAGGED, so every existing deployment's
// cookie names stay byte-identical.
//
// The charset is RFC 6265's cookie-name token, minus the separators: a name
// that cannot become a cookie name is refused loudly at the master rather than
// mangled into one, because a silently rewritten cookie name is invisible
// until a session does not come back.
const INSTANCE_NAME = /^[A-Za-z0-9._-]+$/;

export function resolveInstance({ config = {}, env = {} } = {}) {
    const declared = config.INSTANCE ?? env.INSTANCE ?? "";
    return typeof declared === "string" ? declared.trim() : String(declared).trim();
}

export function instanceTag(instance) {
    const name = typeof instance === "string" ? instance.trim() : "";
    if (name === "") return "";
    if (!INSTANCE_NAME.test(name)) throw new Error("INSTANCE must match " + INSTANCE_NAME + " (it becomes a cookie name), got '" + name + "'");
    return "-" + name;
}

/*
 * Who each a-priori-known port belongs to: port → owner name.
 *
 * The public entry port ("public"), the Vite dev server ("vite"), every FIXED
 * thread (its own name), every listener a module declared in its
 * `listeners.mjs` (minew's device-facing TCP gateway is the in-tree case), and
 * every `PORT_<NAME>` an operator declared (the lower-cased name).
 *
 * First claim wins, so a `PORT_ADMIN` that equals the public port stays the
 * PUBLIC port's — the fixed listener an outside party addresses is never the
 * one that yields.
 */
/**
 * Who answers the outside world, and on which port.
 *
 *   { thread, external, port, candidates, conflict, contradiction }
 *
 * `external` marks the proxy case: the owner binds ß.PUBLIC_PORT itself and is
 * outside the thread port registry (`roles: {}`), so allocation never touches
 * it. Otherwise the owner is an ordinary `roles.servers` thread that IS the
 * public entry because nothing fronts it.
 *
 * `port` is undefined whenever the answer is not knowable, and the reason is
 * named so the master can say which one it is. ß.PUBLIC_PORT must always name a
 * listener that really exists — the CORS allowlist and the Socket.IO build
 * constant are both derived from it, so a plausible-looking guess produces an
 * application that binds successfully and is still unreachable from a browser.
 * Every unknowable case is therefore reported, never defaulted:
 *
 *   conflict       two modules both declare publicListener — one public port
 *                  cannot have two owners, and picking the first would silently
 *                  disable the other.
 *   candidates     several https threads with no proxy to front them. Serving
 *                  more than one public https listener needs a per-thread public
 *                  port model, not a single ß.PUBLIC_PORT.
 *   contradiction  SERVER_PORT and PORT_<THREAD> both declared, disagreeing.
 *                  Both are operator assertions about the same listener; the
 *                  entry would advertise one and bind the other.
 */
export function resolvePublicEntry({ definitions = {}, config = {}, env = {} } = {}) {
    const declaredBy = Object.keys(definitions).filter((name) => definitions[name]?.publicListener === true);
    if (declaredBy.length > 1) return { thread: undefined, external: true, port: undefined, conflict: declaredBy };
    if (declaredBy.length === 1) return { thread: declaredBy[0], external: true, port: resolvePublicPort({ config, env }) };

    const https = Object.keys(definitions).filter((name) => {
        const servers = definitions[name]?.roles?.servers;
        return Boolean(servers) && servers.tls !== false;
    });
    // Plaintext threads are addressed directly too, but they are not the public
    // HTTPS entry — ß.PUBLIC_PORT is what the browser and the CORS allowlist
    // use, and neither speaks to a plaintext thread.
    if (https.length !== 1) return { thread: undefined, external: false, port: undefined, candidates: https };

    const thread = https[0];
    const declared = declaredPublicPort({ config, env });
    // The PORT_<THREAD> channel ALONE, with no fallback: what an operator said
    // about this thread specifically, as opposed to what it declares itself.
    const pinned = toPort(configuredPort(thread, undefined, { config, env }));
    const own = toPort(configuredPort(thread, definitions[thread].roles.servers.port, { config, env }));

    // Both channels name the same listener here, because the thread IS the
    // public entry. Honouring SERVER_PORT would advertise a port that
    // configuredPort() then overrides at allocation — ß.PUBLIC_PORT and the
    // bound port would disagree, which is precisely the split this whole rule
    // exists to prevent.
    if (declared !== undefined && pinned !== undefined && declared !== pinned)
        return { thread, external: false, port: undefined, own, declared, pinned, contradiction: true };

    return { thread, external: false, port: declared ?? own, own, declared, pinned };
}

export function portOwners({ definitions = {}, listeners = {}, publicPort, vitePort, config = {}, env = {} } = {}) {
    const owners = new Map();
    const claim = (value, owner) => { const p = toPort(value); if (p !== undefined && !owners.has(p)) owners.set(p, owner); };

    // Only a listener that will actually bind the public port may own it. With
    // a proxy that is the proxy; without one the https threads are fixed and
    // claim their own ports below, so there is nothing to reserve here and
    // reserving anyway stranded the port. See the note in the doc block.
    const proxied = hasPublicListener(definitions);
    if (proxied) claim(publicPort ?? resolvePublicPort({ config, env }), "public");
    claim(vitePort ?? resolveVitePort({ config, env }), "vite");

    for (const [thread, definition] of Object.entries(definitions)) {
        if (classifyPort(definition, { proxied }) !== "fixed") continue;
        claim(configuredPort(thread, definition.roles.servers.port, { config, env }), thread);
    }

    for (const [name, port] of Object.entries(listeners)) claim(port, name);

    for (const source of [config, env]) {
        for (const [key, value] of Object.entries(source ?? {})) {
            if (!PORT_CHANNEL.test(key)) continue;
            claim(value, key.slice("PORT_".length).toLowerCase());
        }
    }

    return owners;
}

// Every port no dynamic allocation may claim: every owned port (above) plus
// the hints of dynamic threads — a hint belongs to its own thread, so a kernel
// assignment must not be allowed to take a sibling's.
export function reservedPorts({ definitions = {}, listeners = {}, publicPort, vitePort, config = {}, env = {} } = {}) {
    const reserved = new Set(portOwners({ definitions, listeners, publicPort, vitePort, config, env }).keys());
    const proxied = hasPublicListener(definitions);

    for (const [thread, definition] of Object.entries(definitions)) {
        if (classifyPort(definition, { proxied }) !== "dynamic") continue;
        const hint = toPort(configuredPort(thread, definition.roles.servers.port, { config, env }));
        if (hint !== undefined) reserved.add(hint);
    }

    return reserved;
}

// Bind-probe. Resolves to the listening server on success, null when the port
// is taken (or otherwise unbindable) — never throws.
function probe(port, host) {
    return new Promise((resolve) => {
        const server = net.createServer();
        server.once("error", () => resolve(null));
        server.once("listening", () => resolve(server));
        // exclusive: prevent the handle from being shared, so the probe is a
        // real exclusive claim for the duration of the batch.
        server.listen({ port, host, exclusive: true });
    });
}

function close(server) {
    return new Promise((resolve) => { try { server.close(() => resolve()); } catch { resolve(); } });
}

/*
 * Allocate the whole server-thread port map in one batch.
 *
 * definitions  thread name → thread definition (the master's thread_definitions)
 * reserved     Set of ports no dynamic allocation may return
 * owners       port → owner name (portOwners); a hint owned by someone else is never probed
 * host         default bind host (a thread's own roles.servers.host wins)
 * onFallback   (thread, hint, port) — reported once per thread that could not keep its hint
 * onReserved   (thread, hint, owner) — reported when a hint is skipped because it belongs elsewhere
 *
 * Returns { thread: port } for every thread carrying a servers role.
 */
export async function allocatePorts({ definitions = {}, reserved = new Set(), owners, host = "0.0.0.0", config = {}, env = {}, onFallback = () => {}, onReserved = () => {} } = {}) {
    const held = [];
    const ports = {};
    const ownedBy = owners ?? portOwners({ definitions, config, env });
    const proxied = hasPublicListener(definitions);

    try {
        for (const [thread, definition] of Object.entries(definitions)) {
            const cls = classifyPort(definition, { proxied });
            if (cls === "none") continue;

            const servers = definition.roles.servers;
            const bindHost = servers.host || host;

            if (cls === "fixed") {
                // Not probed and never moved: an outside party knows this port
                // a priori, so a clash must surface as the thread's own loud
                // EADDRINUSE, not as a silent relocation. A second instance
                // declares its own via PORT_<THREAD> (entry config or .env) —
                // the same shape ß.SERVER_PORT is for the public port.
                ports[thread] = configuredPort(thread, servers.port, { config, env });
                continue;
            }

            const hint = toPort(configuredPort(thread, servers.port, { config, env }));
            if (hint !== undefined) {
                // A hint is a preference, never a claim: if that port belongs to
                // a listener that binds later (the public port, Vite, a fixed
                // thread, any declared PORT_<NAME>), taking it here would win a
                // race the reservation exists to prevent. Skip straight to a
                // kernel port instead.
                const owner = ownedBy.get(hint);
                if (owner !== undefined && owner !== thread) onReserved(thread, hint, owner);
                else {
                    const socket = await probe(hint, bindHost);
                    if (socket) { ports[thread] = hint; held.push(socket); continue; }
                }
            }

            const acquired = await acquireDynamicPort({ reserved, host: bindHost });
            if (acquired === null) throw new Error(`Could not acquire a free port for thread "${thread}" after ${DYNAMIC_ATTEMPTS} attempts`);
            ports[thread] = acquired.port;
            held.push(acquired.socket);
            onFallback(thread, hint, acquired.port);
        }
    } finally {
        // The batch is complete — release every reservation so the threads can
        // take them. Held for the WHOLE batch, so two threads declaring the
        // same hint cannot both receive it.
        for (const socket of held) await close(socket);
    }

    return ports;
}

// One kernel-assigned port that is not in the reserved set. Rejected
// candidates stay bound until a good one is found, so a re-roll cannot be
// handed the port it just refused.
export async function acquireDynamicPort({ reserved = new Set(), host = "0.0.0.0" } = {}) {
    const rejected = [];
    let result = null;
    for (let attempt = 0; attempt < DYNAMIC_ATTEMPTS && result === null; attempt++) {
        const socket = await probe(0, host);
        if (!socket) continue;
        const port = socket.address()?.port;
        if (port === undefined || reserved.has(port)) { rejected.push(socket); continue; }
        result = { socket, port };
    }
    for (const socket of rejected) await close(socket);
    return result;
}

// Thread-side re-acquisition after a lost race: the master's probe and the
// thread's own bind are not atomic, and a sibling instance can take the port
// in between. Returns a free, non-reserved port with nothing held.
export async function reacquirePort({ reserved = new Set(), host = "0.0.0.0" } = {}) {
    const acquired = await acquireDynamicPort({ reserved, host });
    if (acquired === null) return null;
    await close(acquired.socket);
    return acquired.port;
}
