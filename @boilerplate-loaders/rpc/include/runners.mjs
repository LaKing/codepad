// @DOC The callable behind one rpc/ file: the local runner that invokes the handler in this thread, and the remote runner that sends the call across the transport.
//
// Called by module.mjs while it builds a module's rpc accessors; `resource` is the
// { repository, collection, module, loader, file } the accessor reports from getContext().

function isFunction(i) {
    return Object.prototype.toString.call(i) === "[object Function]" || Object.prototype.toString.call(i) === "[object AsyncFunction]";
}

// `context` is the rpc loader's resource context for the module (import, err).
export async function localRunner(context, resource) {
    // `loader` is the directory the file sits in (rpc/, rpc@dev/, rpc@servers/), not the kind.
    const { module, loader, file } = resource;
    // @import-reviewed the rpc loader's own context for the module (module.mjs passes its `this`): the file joins that module's directory
    const { default: procedure, system } = await context.import("./" + loader + "/" + file);
    if (!isFunction(procedure)) {
        context.err("The default is not a procedure function definition, for ./" + loader + "/" + file);
        return () => {};
    }
    const isSystem = system === true;
    const runner = async function runner(...args) {
        ß.selftest?.observer?.active?.call("rpc", resource);
        const ctx = ß.ModuleManager.getModuleContextForResource(module, loader + "/" + file);
        try {
            // System handlers elevate; others run under the caller's existing
            // in-process context. The inbound cross-thread path makes the same
            // decision in protocol.mjs via runner.system / runner.raw.
            const invoke = () => procedure.call(ctx, ...args);
            return await (isSystem ? ß.context.runAsSystem(invoke) : invoke());
        } catch (e) {
            đ(e);
            throw e;
        }
    };
    // Expose the permission mode + raw procedure so the inbound RPC dispatch
    // (protocol.mjs) can decide context without re-importing or double-wrapping.
    runner.system = isSystem;
    runner.raw = procedure;
    // The same surface as a remote accessor, so a caller that budgets its call
    // does not have to know whether the target happens to be its own thread. A
    // local call is a direct invocation with no transport deadline to budget.
    runner.timeout = () => runner;
    // A hint is a local call like any other: this thread runs it only once it is ready to call itself.
    runner.hint = () => runner;
    runner.getContext = function getRpcResourceContext() {
        return { ...resource };
    };
    return runner;
}

// `Senders` is the transport protocol("rpc") returned to module.mjs.
export function remoteRunner(Senders, resource, remote) {
    const call = (timeoutMs, hint = false) =>
        async function runner(...args) {
            ß.selftest?.observer?.active?.remote(resource, remote);
            // Propagate the caller's context to the receiver as plain data so it can
            // enforce the caller's real permissions (least privilege). The system
            // Symbol is never serialized — a system caller sends only a marker, and
            // the receiver elevates solely from the handler's own `system` flag.
            const cc = ß.context();
            const ctx = ß.context.isSystem(cc) ? { mode: "system" } : { mode: "user", user_id: cc.user_id, groups: cc.groups, permissions: cc.permissions, lang: cc.lang };
            // Selftest attribution across the ONE internal hop. A suite runs on
            // one thread and reaches the others by RPC; without this carry every
            // line the receiver produces for a test looks operational, which is
            // most of what a cross-thread test does.
            //
            // Why this hop and no other: the transport is `ipc://` under
            // ß.RUNTIME.processes/sockets/ (`include/zeromq.mjs`) — a filesystem socket owned
            // by this project's own user, with no network reach and a sibling
            // thread of the same starter at the other end. The envelope already
            // carries user_id/groups/permissions for least-privilege enforcement,
            // so a routing-only marker on the same wire is strictly weaker than
            // trust the framework already places there. The EXTERNAL boundaries
            // (channelio, socket.io, Fox) carry nothing and never read a marker
            // from a packet: a client-settable log router would let a caller make
            // its own warnings disappear from the operator's log, which is worse
            // than the noise this whole mechanism exists to remove.
            if (typeof cc.logTest === "string" && cc.logTest !== "") {
                ctx.logTest = cc.logTest;
                if (cc.logTestProbe === true) ctx.logTestProbe = true;
            }
            return await Senders.get(remote)({ ...resource, args, ctx, timeoutMs, hint });
        };
    const runner = call(undefined);
    // THE PER-CALL DEADLINE, declared by the caller: `rpc.x.<thread>.timeout(ms)(…)`.
    // The application-level deadline is one global constant (`rpc/config/limits.mjs`,
    // 30 s) read at send time, which is right for every ordinary call and wrong for
    // the few that are long BY CONTRACT — a whole selftest suite is one RPC and takes
    // longer than any framework call ever should. Raising the constant for them would
    // stop the deadline from catching a genuinely hung handler everywhere else, so the
    // one caller that knows its work is long states its own budget instead. It binds a
    // NEW runner rather than mutating this one, so a `timeout()` call cannot change the
    // deadline of the accessor everyone else holds.
    runner.timeout = (ms) => {
        const bound = call(ms);
        bound.getContext = runner.getContext;
        return bound;
    };
    // THE HINT MODE, opted into by the caller: `rpc.x.<thread>.hint()(…)` (protocol.mjs, rpcReceive). A receiver
    // that is still booting refuses it at once with RPC_TARGET_NOT_READY instead of parking it at its ready gate,
    // and a ready one runs it on its own per-peer chain, never behind an ordinary call. For refresh hints only:
    // the caller must be able to hold or drop a refused call, and hints keep no order against ordinary calls.
    runner.hint = () => {
        const bound = call(undefined, true);
        bound.getContext = runner.getContext;
        return bound;
    };
    runner.getContext = function getRpcResourceContext() {
        return { ...resource };
    };
    return runner;
}
