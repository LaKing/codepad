# fs - Filesystem helper functions on the global ß.fs namespace

Filesystem helper functions on the global `ß.fs` namespace: async/sync existence checks, recursive file listing, SHA-256 file checksums, one-level directory iteration, and symlink utilities — plus the top-level `ß.sortPathsArrayByFilename`.

## Contracts

- `await ß.fs.isDir(path)` / `await ß.fs.isFile(path)` resolve symlinks (realpath) before the stat and return `false` instead of throwing on missing or unreadable paths. `isDir` additionally accepts an optional Node-style `(err, result)` callback as a second argument.
- `await ß.fs.getFiles(dirPath, basePath = dirPath)` recursively lists files and returns paths **relative to `basePath`**; returns `[]` when `dirPath` is not a directory. Directory and file symlinks are followed, dangling links are skipped, and each real directory is visited at most once so a symlink cycle cannot hang the walk.
- `await ß.fs.getFileChecksum(filePath)` returns the SHA-256 hex digest, or `""` when the path is not a file.
- `inDirsSync` / `inFilesSync` / `inPathsSync(from, process)` iterate ONE directory level and pass the bare entry name (not a full path) to the callback. `traverseFilesSync(from, callback)` recurses and calls `callback(pathRelativeToFrom, filename)`.
- `symlinkFileSync(source, target)` and `symlinkPathSync(source, target)` (currently identical implementations) create the target's parent directories, return `false` without acting when the target already exists or the source is missing, and `true` after linking.
- `uplinkSync(from, destination)` symlinks every entry of `from` into `destination` (created if needed), skipping entries that already exist there; returns `false` when `from` is not a directory.
- `ß.sortPathsArrayByFilename({ modulefiles })` destructures an object with a `modulefiles` array of paths and returns a new array sorted filename-first (path segments reversed, sorted, restored).

## Pitfalls

- **`ß.fs` inherits from `node:fs`; it is not `node:fs`.** `ß.fs.mjs` exports `Object.create(fs)`, and the core-loader allocates a parent namespace before its children, so each `ß.fs.<name>.mjs` helper becomes an own member of that object while the whole `node:fs` surface (`existsSync`, `mkdirSync`, `promises`, …) answers through it, live. The builtin stays untouched: an `import fs from "node:fs"` anywhere in the process sees no framework helper. Consequences: `Object.keys(ß.fs)` and a spread list the helpers only, and a helper file named like a `node:fs` member (`ß.fs.rm.mjs`) can never land — the core-loader skips it and says so in red.
- **The base is `node:fs`, not fs-extra.** The fs-extra-only methods (`mkdirpSync`, `ensureSymlinkSync`, `ensureDir`) do not exist; use `mkdirSync(p, { recursive: true })` / `promises.mkdir(..., { recursive: true })` / `symlinkSync`.
- **No `selftest/` directory here.** A `-general` module loads before the selftest loader, so its tests are hosted in `@system-modules/tester@dev`: `selftest/general-invariants` (the base and the helpers), `selftest@worker/fs-get-files-symlinks` and `selftest@worker/fs-source-walk`.

`getFiles(dir, baseDir, { excludeDirectories })` optionally prunes named directories before recursion. One accumulator avoids argument-count overflow in large trees. The default uses asynchronous filesystem calls. Tree-wide tests on a local checkout can set `localSource: true` to use local metadata calls and yield between directories after 4 ms of work. A single call can take longer. Do not select this mode for network mounts. Both modes use the same traversal order, exclusions and real-directory set. Regression `tester@dev/fs-source-walk` covers both modes.
