// @DOC Every shipped theme must provide the semantic keyboard focus and match colors.
import assert from "node:assert/strict";
export default async function () {
    for (const name of ["light", "dark", "daylight", "cobalt"]) {
        const { default: theme } = await import(`../vue/theme-compounds/${name}.mjs`);
        for (const key of ["highlighted", "focused"]) assert.match(theme.colors[key], /^#[0-9A-Fa-f]{6}$/);
    }
}
