// @DOC The ß.fs base — node:fs's whole surface, with the framework's ß.fs.* helpers attached beside it
// An object that INHERITS from node:fs, not node:fs itself: the core-loader assigns each ß.fs.<name>.mjs helper
// onto this namespace, and on the builtin's own object every `import fs from "node:fs"` in the process — a
// dependency's included — would see them as members of fs. Inheriting keeps the surface live (a later patch of
// fs by a library shows here) and leaves the builtin as Node made it.
// Pitfalls: only the helpers are OWN properties, so Object.keys(ß.fs) and a spread list them alone; and a helper
// file named like a node:fs member (ß.fs.rm.mjs) is refused by the core-loader, which says so in red.
// Constraint: the base is node:fs, not fs-extra — mkdirpSync, ensureSymlinkSync and ensureDir do not exist.
import fs from "node:fs";

export default Object.create(fs);
