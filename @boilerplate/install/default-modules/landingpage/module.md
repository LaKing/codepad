# landingpage - Public Landing Page

Project-specific public-facing landing page served on port 8000.

## Overview

Defines the `landingpage` thread and provides a minimal Vue 3 frontend that serves as the public entry point. The page displays links to the login and admin subdomains.

## Thread Definition

Defined in `threads.mjs` with the following configuration:
- **Thread name:** `landingpage`
- **Port:** 8000
- **Socket.IO:** disabled
- **Build:** `landingpage` (uses `landingpage.vue/` directory)
- **Logging prefix:** circle-W

## Key Files

- `threads.mjs` - Thread definition (port 8000, no socket, landingpage build)
- `module@landingpage.mjs` - Server-side module initialization (minimal)
- `landingpage.vue/index.html` - HTML entry point with favicon and app mount
- `landingpage.vue/index.mjs` - Vue app bootstrap, loads main compounds and mounts
- `landingpage.vue/Index.vue` - Root Vue component with login/admin subdomain links
- `landingpage.vue/global.css` - Disables page overflow scrolling
