// @DOC The MongoDB namespaces a data collection owns beside itself: its version sidecar, legacy per-document version collections, selective queries and registry.
// Core, not the database module: the standalone maintenance tools (databases/tooling/delete-database,
// database/tooling/version-sidecars) name these namespaces without a thread. Module code reads them as
// `ß.COLLECTION_NAMESPACES` (published by @boilerplate/thread.mjs).

export const sidecarName = (collection) => collection + "#versions";
export const legacyName = (collection, id) => collection + "#versions@" + id;
export const selectiveQueriesName = (collection) => collection + "#selective_queries";
export const registryName = (collection) => "__registry__" + collection;
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Anchored on the FULL collection name plus the literal "#versions@" so
// `foo#versions@…` never captures `foobar#versions@…`.
export const legacyPattern = (collection) => new RegExp("^" + escapeRegex(collection) + "#versions@");

// A test that runs module code in a child process with no ß hands this over and imports it there.
export const MODULE_URL = import.meta.url;
