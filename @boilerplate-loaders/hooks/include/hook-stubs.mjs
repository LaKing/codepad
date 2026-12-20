// @DOC Context-scoped hook stubs: `ß.hooks.<name>.withStub(stub, body)` makes the hook answer `stub(...args)` only for calls made in `body`'s own async context.
/* @DOC
Selftests run inside live threads (the boot tester's suite runs while the instance serves
browsers, the browser check included). A test that needs a hook to answer differently —
the "unresolvable user" shape of `ß.hooks.session`, for example — must not reassign the
global `ß.hooks.<name>`: for the whole test every real caller on that thread gets the stub
too. With `session` that rejected real users' sockets as "inactive or invalid user"
(@users-modules/permissions socket.authenticate), and socket.io does not reconnect after a
server-side disconnect, so the page never rendered.

The stub lives in an AsyncLocalStorage store, so it reaches exactly the work started inside
`body`: awaited calls, timers and promise continuations scheduled there. A call from any other
async context — a request, a socket, another test — runs the registered handlers. Nested
`withStub` calls stack; the innermost stub of a name wins. Nothing enters this store outside
`withStub`, so a thread that never stubs pays one `getStore()` per hook call.
*/
import { AsyncLocalStorage } from "node:async_hooks";

const stubs = new AsyncLocalStorage();

// The stub answering `name` in the current async context, or undefined.
export function stubFor(name) {
    return stubs.getStore()?.get(name);
}

export function withStub(name, stub, body) {
    if (typeof stub !== "function") throw new TypeError("withStub(" + name + "): the stub must be a function");
    if (typeof body !== "function") throw new TypeError("withStub(" + name + "): the body must be a function");
    return stubs.run(new Map(stubs.getStore()).set(name, stub), body);
}
