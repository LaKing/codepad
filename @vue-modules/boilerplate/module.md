# boilerplate - Vue language and instance settings

Import the client settings from `@/boilerplate/boilerplate.mjs`.

## Contracts

`hooks@builder/build.boilerplate-constants.mjs` supplies `LANG`, `DEFAULT_LANG`, `LANGUAGES` and `DATA_LANGUAGES` to Vite through `ß_BOILERPLATE`.
The server adds the public settings of the current instance to the cached HTML at startup and after each index refresh.
The client reads the JSON element `bp-runtime` once during module initialization. This needs no extra request.

- `HOSTNAME` identifies the server. `INSTANCE_TAG` separates CSRF and theme cookies on different ports of one host. It is empty on port 443.
- Only the login page asks the optional `loginPageConfig` hook for `GOOGLE_CLIENT_ID` and `PRIVACY_NOTICE`.
- `run/runtimeTransform.mjs` lists the public keys explicitly and escapes every `<` in JSON. Vite serve and the HMR gateway use the same transform.

## Open tabs

`vue/buildWatch.mjs` compares the bundle's `BUILD_ID` with the server fingerprint for `LANG`. A mismatch reloads the current URL.
An application socket supplies the values at each `init-complete` and on `frontend-builds`. A stale client reloads before it mounts the app again.
Pages without an application socket skip build checks. A missing fingerprint leaves the page alone.
The tab remembers a reload target in session storage until the build matches. This stops a stale cache from causing a reload loop.
Tabs opened before the watcher shipped need one normal reload.

## Global Debug Log

The `debuglog.mjs` main-compound assigns `console.log` to `globalThis.Ł` (Polish Ł character), providing a short global debug logging function usable anywhere without imports. It is the BROWSER-side definition of the published glyph — the node-side one lives in `@boilerplate-general/debug-logging/ß.devlog.mjs`. Like the node glyph, `Ł` is authoring scaffolding: shipped client code carries none, and `@system-modules/tester@dev/selftest@worker/no-shipped-devlog.mjs` pins that (this definition is exempt by an adjacent `@devlog-allowed` marker, because it IS the implementation).

## Pitfalls

The file on disk has no instance settings. Serve the HTML through the index cache. Reload the serving thread after changing its configuration.
