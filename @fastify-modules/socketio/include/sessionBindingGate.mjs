// @DOC Per-packet session-binding gate for a cookie-session socket: every inbound event re-verifies the socket's identity (socket.data) before any handler sees it; a refusal is sticky and handed to `refuse`, a verify fault to `fault`.
// Mechanism: socket.use middleware. socket.io runs the middleware chain of each packet independently, so an async
// check would let a later packet overtake an earlier one; the per-socket promise chain calls next() strictly in
// arrival order. Once refused, every later packet is refused without another read. A socket whose data carries no
// user_id (anonymous, or cleared by a permission sweep) passes: its handlers see no identity.
export function installSessionBindingGate(socket, { verify, refuse, fault }) {
    let chain = Promise.resolve(true);
    socket.use((packet, next) => {
        chain = chain.then(async (open) => {
            if (!open) return false;
            if (!socket.data?.user_id) return true;
            try {
                if (await verify(socket.data)) return true;
                await refuse();
            } catch (error) {
                await fault(error);
            }
            return false;
        }).catch(() => false); // a throwing fault handler must not stall every later packet
        chain.then((open) => (open ? next() : next(new Error("session_refused"))));
    });
}
