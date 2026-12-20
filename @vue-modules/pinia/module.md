# pinia - Pinia State Management Initialization

Creates and installs the Pinia instance as a Vue plugin. This is a foundational module that must load before any Pinia stores are used.

## What It Does

The `main-compounds/pinia.mjs` function receives the Vue `app` instance, creates a Pinia store via `createPinia()`, and registers it with `app.use(pinia)`.

## Dependent Modules

The following stores require this module to be initialized first:
- `session-store` (`useSessionStore`)
- `keyboard` (`useKeyboardControll`)
- Any custom Pinia stores defined in project modules

## Usage

No direct imports needed. Once loaded as a main-compound, `defineStore()` works throughout the application:

```javascript
import { defineStore } from "pinia";

export const useMyStore = defineStore("myStore", () => {
    // composition API store
});
```

## Key File

- `vue/main-compounds/pinia.mjs` - Pinia creation and Vue plugin registration
