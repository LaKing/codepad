# builder - Frontend build thread

> **Execution environment:** The source container is for authoring and offline
> checks only. Framework/application startup, restarts, live CLI, selftests,
> database operations and browser verification belong on the selected devstage
> or production host, never in the source container or through a local mount.
> See `@boilerplate/documentation/deployment-environments.md` for host mapping
> and remote execution. Historical local-run examples do not override this rule.

## Contracts

The builder has logging prefix `Ⓑ` and role `builder`. Its lifecycle is `service`
in development and `task` when NODE_ENV is production. There is no fixed thread index.
In development Vite keeps its development server and HMR alive. In production,
it builds the bundles, signals readiness and exits successfully, releasing build memory.
It does not carry the Fastify `servers` role. See threads.mjs and vite/module@builder.mjs.
