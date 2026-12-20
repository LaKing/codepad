# codepad - main Vue application entry point and build registration

The client-side entry for the codepad editor: mounts a loading screen, then swaps in the main `Codepad.vue` app once the socket connection is established, applying every `main-compounds` plugin in sorted order. `hooks/builds.codepad.mjs` registers the build (currently gated by an access predicate that allows all sessions).
