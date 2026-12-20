# vue - Vue Component Registry

Vue 3 component discovery and registration.

## Overview

Discovers Vue components from modules and registers them for build and server access.

## Thread Targeting

Loads in threads with `servers` role via `module@servers.mjs`.

## Boot Sequence

| Step | Action |
|------|--------|
| 4100 | Load Vue components for all builds |

## Component Discovery

Components found in `<module>/<build>.vue/` directories:

```
mymodule/
├── admin.vue/
│   └── MyComponent.vue
└── login.vue/
    └── LoginForm.vue
```

## Usage

Components auto-registered and available in Vue builds matching their directory name.
