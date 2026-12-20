# socketio-client - Vue Socket.IO Client

Browser-side Socket.IO connection layer for Vue builds: one singleton socket per page, app mount/unmount tied to the server's init protocol, reactive connection state, and `module:source:event` namespaced channel wrappers.

## Contracts

**Build check.** The client passes the `builds` map from `init-complete` to the page's build watcher before mounting. A live `frontend-builds` signal runs the same check. See [boilerplate](../../@vue-modules/boilerplate/module.md#open-tabs).

**Lifecycle protocol** (counterpart: `@fastify-modules/socketio/hooks@servers/socketio.init.mjs`). The server emits `authentication` (the socket-hook result object) and, once its sid/connection hooks finish, `init-complete`. On `init-complete` the client sets `socketState.isConnected = true`, runs the registered `onSocket(fn)` handlers (this is how channelio's ChannelSocket/ReactiveSocket/ComponentHandler attach), then awaits `initApp({ socket })`. The conventional entry point mounts `Loading.vue` (spinner) first and inside `initApp` swaps it for the real app, returning `{ app }` — that returned `app` is unmounted by the `disconnect` handler. `init-complete` fires again after a reconnect, but because the socket PERSISTS across reconnects the `onSocket` installers run only ONCE (a `socketInstalled` guard, issue 0710#003) — re-running them would stack duplicate listeners. Only `initApp` re-runs on reconnect, remounting the app fresh; a compound with app-lifetime globals (listeners/timers/console) must be idempotent at that scope (see 0710#003 / 0712#001).

**Connection URL.** If the build-time globals `ß.SOCKETIO_HOSTNAME` and `ß.SOCKETIO_SERVER_PORT` are defined (injected for serve builds by `@fastify-modules/socketio/hooks@builder/build.hostname-port.mjs`), the client connects to `https://<host>:<port>`; otherwise same-origin. Options are always `{ secure: true, withCredentials: true }`.

**Channel namespacing.** `Socket({ module, source })` returns a `$socket` wrapper whose `on`/`emit`/`off` prefix the event name, so `$socket.emit("update", data)` sends the raw event `module:source:update`. `$socket.emit` is async: it polls every 100 ms until the socket is connected before emitting. `on`/`off` register on the raw socket immediately, connected or not. `channel()` returns `{ module, source }`.

**Reactive state.** `socketState` is `reactive({ isConnected, sid, options })`; `isConnected`/`sid` are set on `init-complete` and cleared on `disconnect`. `Client()` exposes `{ Socket: () => socket, socket, socketState }` for raw access.

**Why the socket closed** (`vue/lostConnectionHandler.mjs` `disconnectKind`). One second after a disconnect the page shows one of three states:
- `session-ended`: the server sent `session-ended` before the cut (`@fastify-modules/socketio/module.md`). The page shows the panel `#session-ended`, "You are signed out". Its button reloads the page, and a login-gated application then shows the login.
- `not-authenticated`: no authentication hook returned `true`. The page shows the panel "Not signed in" (id `connection-lost`).
- `connection-lost`: every other disconnect (network loss, restart, shutdown, an administrator's disconnect). The page shows the red overlay `#connection-lost`.

Whether the page comes back depends on the reason of the disconnect, not on the state it shows. After a transport loss (`transport close`, `transport error`, `ping timeout`) socket.io reconnects by itself. `io server disconnect` is terminal: the server closed the socket on purpose, socket.io does not reconnect, and the user must reload the page.

Only the explicit signal selects `session-ended`. Do not derive a logout from the disconnect reason: a logout, an orderly shutdown and an administrator's disconnect can all give `io server disconnect`. Selftest: `selftest@worker/disconnect-kind`.

**Session watch** (`vue/pageSessionWatch.mjs`, `vue/sessionWatch.mjs`). A signed-in page without an application socket calls `pageSessionWatch.start()`. It connects to the `/session-watch` namespace and goes to `/` when the server sends `session-ended`. A disconnect or a failed connect does nothing: after a transport loss socket.io reconnects, and the server closes a watch with `io server disconnect` only right after the signal. `pause()` and `resume()` enclose the page's own `POST /logout` (`@login-modules/logout` `postLogout`); without `start()` they do nothing. Selftest: `selftest@worker/session-watch-client`.

**`redirect` event.** A server-emitted `redirect` sets `window.location.href` to the payload.

## Pitfalls

- `socketState.isConnected` becomes true only on `init-complete`, not on the raw socket `connect` event — between connect and init-complete the socket is live but the state says disconnected.
- The server drops sockets whose authentication hook returned no `true` value, so on disconnect the client checks the received `authentication` object and replaces the disconnect reason with an "Authentication failed" bilingual message; an instant disconnect usually means auth failure, not network trouble.
- Disconnection destroys Vue state: the app is unmounted, and after a 1 s delay `lostConnectionHandler` injects a raw-HTML panel (logo + multilingual messages; Contracts, Why the socket closed) into `document.body`; `reconnectionHandler` removes it on the next `init-complete` and the app remounts from scratch.
- `Socket()` called without `module`/`source` only logs a `console.error` and still returns a wrapper — events would be namespaced with `undefined:undefined:`.
