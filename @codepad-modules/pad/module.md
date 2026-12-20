# pad - collaborative code editing over the CodeMirror 6 collab protocol

Real-time multi-user editing of a single file, backed by a server-side `Pad` per file that tracks an append-only update log and rebases concurrent edits. Also provides whole-document read/write, in-editor prettier/run, preview panes, and an MCP tool set that lets an assistant drive the user's editor.

## Contracts

- **Pads are keyed by realpath, not the requested path.** `getPad`/`leavePad`/`serverSideEdit`/`pushUpdatePad`/`updatePadContent` all compute `key = Files.get(pad).realpath || pad`, so every symlink pointing at the same file shares one `Pad` instance and one set of connected sessions.
- **Two distinct socket handlers.** `socket/CodemirrorPad.mjs` speaks the collab protocol (`getDocument`, `pushUpdates`, `pullUpdates`, `escape`) and is the live-editing path. `socket/Pad.mjs` is a whole-document API (`getDocument`/`setDocument`, `prettier`, and `file` to run `.js`/`.mjs`/`.sh`). Both validate every path with `Files.validatePath(pad, roots)`.
- **External edits fold into the collab log.** `Pad.setContent` diffs (diff-match-patch) the current doc against new content and pushes the delta as `clientID:"server"` updates, so a server-side change (`serverSideEdit`) reaches open editors without a full reload.
- **MCP aid tools (`aid@mcp/`) run in the MCP thread and reach live state over IPC.** Read tools use `fun/askThread.mjs` (a `pad:request`/`pad:reply` request/response bus, 5s timeout) answered by the `pad:request` handler; write/broadcast tools (`openPad`, `toggleFolder`, `cursorPosition`) emit `mcp:*` events to the `codepad` thread. The `pad:request` and `mcp:*` handlers are only wired when `ß.THREAD === "codepad"` (see `module@servers.mjs`), so the tools only work when a codepad thread is present.
- **Preview panes fetch via `Pad.getDocument` and poll every 2s.** `HtmlPreview.vue` renders file HTML in a sandboxed iframe (`sandbox="allow-scripts"`, deliberately no `allow-same-origin`, so previewed scripts cannot reach the app session). `MarkdownPreview.vue` runs `marked` then `DOMPurify.sanitize` — collaborator-authored markdown is untrusted.

## Pitfalls

- **Saving an empty document deletes the file.** `run@servers/write.mjs` treats `content.length === 0` as a delete: it `fs.unlink`s the file and calls `Pads.deleteFile`. Non-empty writes are debounced (~100ms, last-writer-wins per path).
- **The collab history is capped, not compacted.** `Pad` rejects `pushUpdates` once the log reaches `MAX_UPDATES` (500000), and `CodemirrorPad` rejects any single `pushUpdates` payload over ~1MB. There is no resync/rebase-from-base path, so a pad that hits the ceiling stops accepting edits until reopened.
