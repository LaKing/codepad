// @DOC Frontend impose — declares and validates cross-module dependencies on the Vue side
// Usage in Vue components:
//   import { impose } from "@/boilerplate/impose.mjs";
//   impose("socketio-client");
//
// Build-time: the scanner validates impose() calls and fails the build (exit 108) for missing modules.
// Runtime: impose() checks against the generated available-modules list and logs errors to the console.

import { availableModules } from "@/available-modules.mjs";

/**
 * Declare a frontend module dependency.
 * Logs an error to the browser console if the module is not available in this build.
 * @param {string} dependency - The module name being depended on
 */
export function impose(dependency) {
    if (!availableModules.has(dependency)) {
        console.error(`[impose] Frontend dependency "${dependency}" is not available in this build`);
    }
}

export default impose;
